// STEP 01 프로토타입의 IFC4 내보내기를 옮긴 것.
// 작업 7(IFC 내보내기 이식)에서 새 데이터 모델 기반으로 교체된다. 지금은 CI의 IFC 검증 파이프라인을 세우는 용도.
import { derivedGlobalId, newGlobalId, type GlobalId } from '../model/globalId';
import { plainProfile, profileArea, reverseRing } from '../model/profile';
import { isBuiltinPart } from '../model/parts';
import type { PartRole, Point2, Profile, ProfileArc, ProfileRing, WallLayer, WallLine } from '../model/types';
import { isHollow, type FamilyCategory } from '../model/types';
import { t } from '../i18n';
import type { PlaneExtrusionSolid, PrismSolid, RevolveSolid, SolidForm } from '../geometry/kernel';
import { cutGroups } from '../geometry/kernel';
import { prismFaces, range as planeRange, zAt } from '../geometry/prism';
import { formPrism } from '../model/forms';
import { planeFrame, rotateDir, rotatePoint, toWorld, type Vec3 } from '../geometry/workPlane';
import { stepLength, stepReal, stepString } from './step';

export type { Point2 };

export interface SolidMesh {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/** 형상 한 벌: 요소 전체, 또는 구성이 섞인 요소의 한 구성 */
export interface BodyInput {
  forms: readonly SolidForm[];
  sweepMeshes?: readonly (SolidMesh | undefined)[];
  mesh?: SolidMesh;
  zRange?: readonly [number, number];
  volume?: number;
  /** 서로 겹치지 않는 솔리드들(벽의 레이어): 합치지 않고 SweptSolid 여러 개로 */
  separate?: true;
}

/** 벽 (IfcWall). 형상은 forms(구성 하나) 또는 parts(여럿)에, 벽의 좌표계로 */
export interface WallInput {
  readonly type: { readonly id: GlobalId; readonly name: string; readonly layers: readonly (WallLayer & { readonly name: string })[] };
  /** 벽 좌표계의 원점과 X 방향 (평면) */
  readonly origin: Point2;
  readonly dir: Point2;
  readonly line: WallLine;
  /** 위치선에서 바깥면까지 (벽 좌표계의 Y) */
  readonly offset: number;
  readonly sense: 'POSITIVE' | 'NEGATIVE';
  readonly length: number;
  readonly width: number;
  readonly height: number;
  /** 문·창 자리를 뺀 옆면 넓이 (mm²) */
  readonly netSide: number;
}

/** 벽에 놓은 문·창. 형상은 forms에, 자기 좌표계(원점 = 개구부 아래 가운데, X = 폭, Y = 실외)로 */
export interface OpeningInput extends OpeningProduct {
  /** 안에 든 패밀리 가운데 따로 세는 것들. 같은 개구부를 채우는 문·창으로 나간다 */
  readonly shared?: readonly (OpeningProduct & { readonly id: GlobalId; readonly name: string; readonly at: readonly [number, number, number]; readonly angle: number; readonly forms: readonly SolidForm[] })[];
  /** 붙은 벽. 벽 요소가 없는 곳에 놓았으면 없음 */
  readonly hostId?: GlobalId;
  /** 벽을 뚫은 네모 [왼쪽, 아래, 오른쪽, 위] (자기 좌표) */
  readonly hole?: readonly [number, number, number, number];
  readonly origin: Point2;
  readonly dir: Point2;
  /** 벽을 뚫는 범위 (Y) */
  readonly through: readonly [number, number];
}
/** 문·창, 바닥 위에 놓은 패밀리 하나로 나가는 것 */
export interface OpeningProduct {
  /** 형상과 같은 순서의 스윕 메시 */
  readonly sweepMeshes?: readonly (SolidMesh | undefined)[] | undefined;
  readonly category: FamilyCategory;
  readonly type: { readonly id: GlobalId; readonly name: string };
  readonly width: number;
  readonly height: number;
  /** forms와 같은 순서의 재료 이름 */
  readonly formStyles: readonly (SurfaceStyle | undefined)[];
  /** 형상의 재료들 (이름) */
  readonly materials: readonly string[];
  readonly props: readonly { readonly name: string; readonly kind: 'length' | 'number' | 'boolean' | 'text'; readonly value: string | number | boolean }[];
}

/** 바닥 위에 놓는 패밀리의 클래스와, 유형의 끝에 붙는 값 */
const PLAIN: Readonly<Partial<Record<FamilyCategory, { readonly cls: string; readonly type: string }>>> = {
  furniture: { cls: 'IFCFURNITURE', type: '.NOTDEFINED.,.NOTDEFINED.' },
  sanitary: { cls: 'IFCSANITARYTERMINAL', type: '.NOTDEFINED.' },
  stair: { cls: 'IFCSTAIR', type: '.NOTDEFINED.' },
  railing: { cls: 'IFCRAILING', type: '.NOTDEFINED.' },
  generic: { cls: 'IFCBUILDINGELEMENTPROXY', type: '.NOTDEFINED.' },
};

/** 겉모습 (IfcSurfaceStyle): 재료와 마감색의 이름, 색, 투명도(%) */
export interface SurfaceStyle {
  readonly name: string;
  /** #rrggbb. 없으면 회색 */
  readonly color?: string;
  readonly transparency?: number;
}

/** 바닥 (IfcSlab). 형상은 forms 또는 parts에, 윗면이 Z = 0 */
export interface FloorInput {
  /** 천장이면: 천장고, 플레넘을 뺀 두께, 플레넘의 두께(위에 바닥이 있을 때, 가장 작은 값) */
  readonly ceiling?: { readonly height: number; readonly thickness: number; readonly plenum?: number };
  readonly type: WallInput['type'];
  readonly width: number;
  /** 경계의 둘레(구멍 포함), 바깥 경계 면적, 구멍을 뺀 면적 (mm, mm²) */
  readonly perimeter: number;
  readonly gross: number;
  readonly net: number;
  /** 구멍을 메운 바닥의 체적 (mm³) */
  readonly grossVolume: number;
}

export interface ExtrusionInput {
  /** 재료 이름 (IfcMaterial) */
  material?: string;
  style?: SurfaceStyle;
  /** 마감색의 이름 */
  finish?: string;
  wall?: WallInput;
  floor?: FloorInput;
  opening?: OpeningInput;
  globalId?: GlobalId;
  name: string;
  /** 구성 (OpenBIM_Identity.Composition). 구분없음이면 쓰지 않는다 */
  part?: PartRole;
  /** 구분의 이름 (사용자가 만든 구분은 이것을 쓴다) */
  partName?: string;
  /**
   * 구성이 섞인 모델 인플레이스: 구성마다 IfcBuildingElementPart로 쓰고 요소가 그것을 모은다(IfcRelAggregates).
   * 있으면 요소 자체의 형상은 쓰지 않는다
   */
  parts?: readonly (BodyInput & { readonly part: PartRole; readonly partName?: string; readonly material?: string; readonly style?: SurfaceStyle; readonly finish?: string; /** 같은 구분에 재료나 색이 여럿일 때 GlobalId를 나누는 값 */ readonly key?: string })[];
  /** 반시계 방향 닫힌 프로파일 꼭짓점 (마지막 점은 첫 점과 다르게) */
  profile: readonly Point2[];
  /** 호 변 (시작·중간·끝 세 점). 있으면 IfcIndexedPolyCurve로 쓴다 */
  arcs?: readonly ProfileArc[];
  /** 구멍 (반시계로 저장한 닫힌 선들). 있으면 IfcArbitraryProfileDefWithVoids로 쓴다 */
  holes?: readonly ProfileRing[];
  /** 요소 바닥 절대 Z (mm) = 레벨 높이 + 기준 간격띄우기 */
  baseElevation: number;
  /** 소속 레벨 (ExportOptions.levels의 id). 없으면 첫 레벨 */
  levelId?: GlobalId;
  height: number;
  /**
   * 모델 인플레이스: 있으면 profile·arcs·holes·height 대신 이 형상들로 쓴다 — 솔리드 합치기(UNION) 후
   * 보이드 빼기(DIFFERENCE)의 IfcBooleanResult 트리('CSG' 표현). 솔리드 하나뿐이면 지금처럼 SweptSolid
   */
  forms?: readonly SolidForm[];
  /** 스윕 형상의 커널 메시 (forms와 같은 순서, 스윕이 아닌 자리는 비움). 스윕이 있으면 반드시 있어야 한다 */
  sweepMeshes?: readonly (SolidMesh | undefined)[];
  /**
   * 합치고 뺀 전체 결과의 메시. 있으면 불리언 트리 대신 이 면 집합 하나로 쓴다. 삼각형 면 집합이 낀 불리언은
   * 뷰어의 형상 엔진에 따라 일부가 사라진다 (결정사항 2026-12-23)
   */
  mesh?: SolidMesh;
  /** 회전·스윕이 있는 인플레이스의 전체 아래·위 높이 (커널 결과). Height 물량용 */
  zRange?: readonly [number, number];
  /** 체적 (mm³). 인플레이스는 형상 커널이 계산한 값을 넣는다. 없으면 Volume 물량을 쓰지 않음 */
  volume?: number;
}

/** 실 (IfcSpace). 도형은 마감면까지, 레벨의 높이에서 위로 */
export interface SpaceInput {
  readonly id: GlobalId;
  readonly name: string;
  readonly number?: string;
  readonly levelId: GlobalId;
  readonly use: string;
  readonly habitable: boolean;
  /** 층 바닥면적에 넣는 실인가 */
  readonly counted: boolean;
  /** 둘러싸이지 않은 실은 없음 */
  readonly shape?: { readonly profile: Profile; readonly height: number; /** mm, mm² */ readonly perimeter: number; readonly net: number; readonly legal: number };
}

export interface ExportOptions {
  projectName: string;
  fileName: string;
  author?: string;
  /** 테스트용: 파일 타임스탬프 고정 */
  timestamp?: string;
  /** 레벨 → IfcBuildingStorey (GlobalId 그대로). 없으면 'Level 1'(0) 하나 */
  levels?: readonly ExportLevel[];
  joins?: readonly ExportJoin[];
  spaces?: readonly SpaceInput[];
  /** 대지의 위치와 진북(+Y에서 시계 방향, 도). 정한 것만 쓴다 */
  site?: { readonly latitude?: number | undefined; readonly longitude?: number | undefined; readonly trueNorth?: number | undefined } | undefined;
}

/** 도 → 도·분·초·백만분의 초 (IfcCompoundPlaneAngleMeasure). 부호는 모두 같다 */
export function compoundAngle(deg: number): string {
  const s = deg < 0 ? -1 : 1;
  const all = Math.round(Math.abs(deg) * 3.6e9);
  return `(${[Math.floor(all / 3.6e9), Math.floor(all / 6e7) % 60, Math.floor(all / 1e6) % 60, all % 1e6].map((v) => v && v * s).join(',')})`;
}

/** 벽과 벽의 접합, 바닥과 벽의 맞물림 */
export interface ExportJoin {
  id: GlobalId;
  relating: GlobalId;
  related: GlobalId;
  /** relating·related의 어디가 만나는가. 없으면 바닥과 벽(IfcRelConnectsElements) */
  at?: readonly ['a' | 'b' | 'mid', 'a' | 'b' | 'mid'];
}

export interface ExportLevel {
  id: GlobalId;
  name: string;
  elevation: number;
}

export function exportExtrusionsIfc(elements: readonly ExtrusionInput[], options: ExportOptions): string {
  const lines: string[] = [];
  let n = 0;
  const E = (body: string): string => {
    n++;
    lines.push(`#${n}=${body};`);
    return `#${n}`;
  };
  const G = (id?: GlobalId) => `'${id ?? newGlobalId()}'`;
  const P3 = (x: number, y: number, z: number) =>
    E(`IFCCARTESIANPOINT((${stepLength(x)},${stepLength(y)},${stepLength(z)}))`);

  const origin = P3(0, 0, 0);
  const dirZ = E('IFCDIRECTION((0.,0.,1.))');
  const dirX = E('IFCDIRECTION((1.,0.,0.))');
  const wcs = E(`IFCAXIS2PLACEMENT3D(${origin},${dirZ},${dirX})`);
  const tn = options.site?.trueNorth;
  const r = ((tn ?? 0) * Math.PI) / 180;
  const north = tn === undefined ? '$' : E(`IFCDIRECTION((${[Math.sin(r), Math.cos(r)].map((x) => stepReal(Math.abs(x) < 1e-12 ? 0 : x)).join(',')}))`);
  const context = E(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${wcs},${north})`);
  const body = E(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${context},$,.MODEL_VIEW.,$)`);
  const units = E(
    `IFCUNITASSIGNMENT((${[
      E('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)'),
      E('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'),
      E('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'),
      E('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)'),
    ].join(',')}))`,
  );
  const project = E(`IFCPROJECT(${G()},$,${stepString(options.projectName)},$,$,$,$,(${context}),${units})`);

  // 방향·작도점은 유효숫자 12자리, 0에 가까운 값은 0으로
  const real = (x: number) => stepReal(Math.abs(x) < 1e-12 ? 0 : x);
  const dir3 = (d: Vec3) => E(`IFCDIRECTION((${d.map(real).join(',')}))`);
  const placement = (relativeTo: string | null, z = 0, at?: Point2, dir?: Point2) => {
    const point = z || at ? P3(at?.[0] ?? 0, at?.[1] ?? 0, z) : origin;
    const axis = E(`IFCAXIS2PLACEMENT3D(${point},${dir ? `${dirZ},${dir3([dir[0], dir[1], 0])}` : '$,$'})`);
    return E(`IFCLOCALPLACEMENT(${relativeTo ?? '$'},${axis})`);
  };
  const sitePl = placement(null);
  const { latitude, longitude } = options.site ?? {};
  const where = latitude === undefined || longitude === undefined ? '$,$' : `${compoundAngle(latitude)},${compoundAngle(longitude)}`;
  const site = E(`IFCSITE(${G()},$,'Site',$,$,${sitePl},$,$,.ELEMENT.,${where},$,$,$)`);
  const buildingPl = placement(sitePl);
  const building = E(`IFCBUILDING(${G()},$,'Building',$,$,${buildingPl},$,$,.ELEMENT.,$,$,$)`);
  // 레벨마다 IfcBuildingStorey: 배치는 건물 기준 Z = 레벨 높이, Elevation도 같은 값
  const levels: readonly (ExportLevel | { id?: undefined; name: string; elevation: number })[] = options.levels?.length
    ? [...options.levels].sort((a, b) => a.elevation - b.elevation)
    : [{ name: 'Level 1', elevation: 0 }];
  const storeys = levels.map((l) => {
    const pl = placement(buildingPl, l.elevation);
    const ref = E(`IFCBUILDINGSTOREY(${G(l.id)},$,${stepString(l.name)},$,$,${pl},$,$,.ELEMENT.,${stepLength(l.elevation)})`);
    return { id: l.id, elevation: l.elevation, pl, ref, products: [] as string[] };
  });
  const storeyOf = (id?: GlobalId) => storeys.find((s) => s.id && s.id === id) ?? storeys[0]!;
  E(`IFCRELAGGREGATES(${G()},$,$,$,${project},(${site}))`);
  E(`IFCRELAGGREGATES(${G()},$,$,$,${site},(${building}))`);
  E(`IFCRELAGGREGATES(${G()},$,$,$,${building},(${storeys.map((s) => s.ref).join(',')}))`);

  const styles = new Map<string, string>();
  /** 겉모습마다 표면 스타일 하나. 색도 투명도도 없으면 회색 */
  const styleOf = (s?: SurfaceStyle): string => {
    const own = s && (s.color || s.transparency) ? s : undefined;
    const k = own ? `${own.name}|${own.color}|${own.transparency}` : '';
    if (!styles.has(k)) {
      const rgb = own?.color ? [1, 3, 5].map((i) => stepReal(Math.round((parseInt(own.color!.slice(i, i + 2), 16) / 255) * 1e4) / 1e4)).join(',') : '0.82,0.82,0.82';
      styles.set(k, E(`IFCSURFACESTYLE(${stepString(own?.name ?? 'Default')},.BOTH.,(${E(`IFCSURFACESTYLESHADING(${E(`IFCCOLOURRGB($,${rgb})`)},${stepReal((own?.transparency ?? 0) / 100)})`)}))`));
    }
    return styles.get(k)!;
  };

  let usesCsg = false;
  const profileDef = (p: Profile): string => {
    const outerCurve = profileCurve(E, p);
    // 구멍은 관례대로 시계 방향(바깥과 반대)으로 쓴다
    return p.holes?.length
      ? E(`IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,${outerCurve},(${p.holes.map((h) => profileCurve(E, reverseRing(h))).join(',')}))`)
      : E(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${outerCurve})`);
  };
  const extruded = (p: Profile, z0: number, z1: number): string => {
    const position = E(`IFCAXIS2PLACEMENT3D(${z0 ? P3(0, 0, z0) : origin},$,$)`);
    return E(`IFCEXTRUDEDAREASOLID(${profileDef(p)},${position},${dirZ},${stepLength(z1 - z0)})`);
  };

  /** 작업면 익스트루전: 면의 좌표계에 놓고 법선 방향으로 */
  const planeExtruded = (f: PlaneExtrusionSolid): string => {
    const fr = planeFrame(f.plane);
    const o = toWorld(fr, [0, 0], f.z0);
    const position = E(`IFCAXIS2PLACEMENT3D(${E(`IFCCARTESIANPOINT((${o.map(real).join(',')}))`)},${dir3(fr.w)},${dir3(fr.u)})`);
    return E(`IFCEXTRUDEDAREASOLID(${profileDef(f.profile)},${position},${dirZ},${stepLength(f.z1 - f.z0)})`);
  };
  /** 회전: 시작 각도만큼 돌린 작업면에 단면을 놓고, 그 면의 축 둘레로 나머지 각도 회전 */
  const revolved = (f: RevolveSolid): string => {
    const fr = planeFrame(f.plane);
    const a = toWorld(fr, f.axis[0]);
    const b = toWorld(fr, f.axis[1]);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const d: Vec3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L];
    const t0 = (f.angle0 * Math.PI) / 180;
    const o = rotatePoint(fr.o, a, d, t0);
    const position = E(`IFCAXIS2PLACEMENT3D(${E(`IFCCARTESIANPOINT((${o.map(real).join(',')}))`)},${dir3(rotateDir(fr.w, d, t0))},${dir3(rotateDir(fr.u, d, t0))})`);
    const axis = E(
      `IFCAXIS1PLACEMENT(${P3(f.axis[0][0], f.axis[0][1], 0)},${dir3([(f.axis[1][0] - f.axis[0][0]) / L, (f.axis[1][1] - f.axis[0][1]) / L, 0])})`,
    );
    return E(`IFCREVOLVEDAREASOLID(${profileDef(f.profile)},${position},${axis},${stepReal(((f.angle1 - f.angle0) * Math.PI) / 180)})`);
  };
  /**
   * 기운 기둥 조각. 두께가 고른 조각은 기운 면에 놓은 단면을 수직으로 민 SweptSolid, 두께가 변하는 조각은 IfcFacetedBrep
   */
  const prismSolid = (f: PrismSolid): string => {
    const p = formPrism(f);
    if (Math.abs(f.lo[0] - f.hi[0]) < 1e-12 && Math.abs(f.lo[1] - f.hi[1]) < 1e-12) {
      const [a, b] = f.lo;
      const o = p.region.outer[0]!;
      const n = Math.hypot(a, b, 1);
      const w: Vec3 = [-a / n, -b / n, 1 / n];
      const k = Math.hypot(1, a);
      const u: Vec3 = [1 / k, 0, a / k];
      const v: Vec3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
      const flat = (q: Point2): Point2 => {
        const d: Vec3 = [q[0] - o[0], q[1] - o[1], a * (q[0] - o[0]) + b * (q[1] - o[1])];
        return [d[0] * u[0] + d[1] * u[1] + d[2] * u[2], d[0] * v[0] + d[1] * v[1] + d[2] * v[2]];
      };
      const position = E(`IFCAXIS2PLACEMENT3D(${P3(o[0], o[1], zAt(f.lo, o[0], o[1]))},${dir3(w)},${dir3(u)})`);
      const profile: Profile = { outer: p.region.outer.map(flat), ...(p.region.holes.length ? { holes: p.region.holes.map((h) => ({ outer: h.map(flat) })) } : {}) };
      return E(`IFCEXTRUDEDAREASOLID(${profileDef(profile)},${position},${dir3([u[2], v[2], w[2]])},${stepLength(f.hi[2] - f.lo[2])})`);
    }
    const points = new Map<string, string>();
    const at = (q: Vec3): string => {
      const c = q.map((x) => real(Math.round(x * 1000) / 1000)).join(',');
      if (!points.has(c)) points.set(c, E(`IFCCARTESIANPOINT((${c}))`));
      return points.get(c)!;
    };
    const faces = prismFaces(p).flatMap(({ rings }) => {
      const loops = rings.map((r) => r.map(at).filter((x, i, l) => x !== l[(i + 1) % l.length]));
      if (loops[0]!.length < 3) return [];
      const bounds = loops.filter((l) => l.length > 2).map((l, i) => E(`${i ? 'IFCFACEBOUND' : 'IFCFACEOUTERBOUND'}(${E(`IFCPOLYLOOP((${l.join(',')}))`)},.T.)`));
      return [E(`IFCFACE((${bounds.join(',')}))`)];
    });
    return E(`IFCFACETEDBREP(${E(`IFCCLOSEDSHELL((${faces.join(',')}))`)})`);
  };
  /** 스윕: 꺾인 곳의 마이터를 IFC 스윕 솔리드로는 정의할 수 없어서, 커널이 만든 닫힌 삼각형 면 집합으로 쓴다 */
  const faceSet = (m: SolidMesh): string => {
    const index = new Map<string, number>();
    const coords: string[] = [];
    const at = (i: number): number => {
      const c = `(${[0, 1, 2].map((j) => real(Math.round(m.positions[i * 3 + j]! * 1000) / 1000)).join(',')})`;
      let k = index.get(c);
      if (k === undefined) {
        coords.push(c);
        index.set(c, (k = coords.length));
      }
      return k;
    };
    const faces: string[] = [];
    // 두께 없는 면은 화면에서 양쪽으로 보이게 앞뒤로 두 번 들어 있다: 한 번만 쓰고 닫히지 않은 것으로 적는다
    const seen = new Set<string>();
    let closed = true;
    for (let i = 0; i < m.indices.length; i += 3) {
      const t = [at(m.indices[i]!), at(m.indices[i + 1]!), at(m.indices[i + 2]!)];
      if (new Set(t).size !== 3) continue;
      const k = [...t].sort((a, b) => a - b).join();
      if (seen.has(k)) closed = false;
      else faces.push(`(${t.join(',')})`);
      seen.add(k);
    }
    return E(`IFCTRIANGULATEDFACESET(${E(`IFCCARTESIANPOINTLIST3D((${coords.join(',')}))`)},$,${closed ? '.T.' : '.F.'},(${faces.join(',')}),$)`);
  };

  /** 커널이 만든 삼각형으로 쓰는 것 */
  const isSwept = (f: SolidForm) => f.kind === 'sweep' || f.kind === 'sweep3d' || f.kind === 'mesh';

  /** 형상 한 벌 → IfcProductDefinitionShape */
  const bodyShape = (el: BodyInput & { readonly style?: SurfaceStyle; readonly formStyles?: readonly (SurfaceStyle | undefined)[] }, name: string, reps: readonly string[] = []): string => {
    const { forms } = el;
    const whole = el.mesh?.indices.length ? faceSet(el.mesh) : null;
    const itemOf = (f: SolidForm, i: number): string => {
      if (f.kind === 'revolve') return revolved(f);
      if (f.kind === 'extrude') return planeExtruded(f);
      if (f.kind === 'prism') return prismSolid(f);
      if (f.kind === undefined) return extruded(f.profile, f.z0, f.z1);
      const mesh = el.sweepMeshes?.[i];
      if (!mesh?.indices.length) throw new Error(`스윕 형상의 메시가 없음: ${name}`);
      return faceSet(mesh);
    };
    const items = whole ? [] : forms.map(itemOf);
    const solids = items.filter((_, i) => !forms[i]!.void);
    if (el.separate) {
      if (!solids.length) return reps.length ? E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${reps.join(',')}))`) : '$';
      items.forEach((x, i) => !forms[i]!.void && E(`IFCSTYLEDITEM(${x},(${styleOf(el.formStyles ? el.formStyles[i] : el.style)}),$)`));
      const sweeps = forms.filter((f) => isSwept(f)).length;
      const breps = forms.filter((f) => f.kind === 'prism' && (Math.abs(f.lo[0] - f.hi[0]) >= 1e-12 || Math.abs(f.lo[1] - f.hi[1]) >= 1e-12)).length;
      return E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${[...reps, E(`IFCSHAPEREPRESENTATION(${body},'Body',${sweeps === forms.length ? "'Tessellation'" : sweeps ? "'SurfaceOrSolidModel'" : !breps ? "'SweptSolid'" : breps === forms.length ? "'Brep'" : "'SolidModel'"},(${solids.join(',')}))`)].join(',')}))`);
    }
    // 솔리드 하나 = SweptSolid, 여럿이거나 보이드가 있으면 불리언 트리(CSG): 솔리드 합치기 → 보이드 빼기
    // 보이드마다 자르는 솔리드가 다르면 같은 보이드들이 자르는 것끼리 따로 하고 그 결과를 합친다
    const join = (op: 'UNION' | 'DIFFERENCE', list: readonly string[]) => list.reduce((a, b) => E(`IFCBOOLEANRESULT(.${op}.,${a},${b})`));
    const tools = new Map(whole ? [] : forms.flatMap((f, i) => (f.void ? [[i, join('DIFFERENCE', [items[i]!, ...(f.carve ?? []).map((c) => itemOf(c, -1))])] as const] : [])));
    const item = whole ?? join('UNION', cutGroups(forms).map((g) => join('DIFFERENCE', [join('UNION', g.solids.map((i) => items[i]!)), ...g.voids.map((i) => tools.get(i)!)])));
    const csg = item !== (whole ?? solids[0]);
    usesCsg ||= csg;
    E(`IFCSTYLEDITEM(${item},(${styleOf(el.style)}),$)`);
    const rep = E(`IFCSHAPEREPRESENTATION(${body},'Body',${whole ? "'Tessellation'" : csg ? "'CSG'" : isSwept(forms.find((f) => !f.void)!) ? "'Tessellation'" : "'SweptSolid'"},(${item}))`);
    return E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  };
  const quantitySet = (product: string, qs: readonly string[]) => {
    if (!qs.length) return;
    const quantities = E(`IFCELEMENTQUANTITY(${G()},$,'OpenBIM_BaseQuantities',$,$,(${qs.join(',')}))`);
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${product}),${quantities})`);
  };
  /** 인플레이스: 높이 = 형상들의 위·아래 범위, 체적 = 형상 커널의 불리언 결과 */
  const bodyQuantities = (el: BodyInput): string[] => {
    const spans = el.forms.flatMap((f) => (f.kind === undefined ? [f] : f.kind === 'prism' ? [{ z0: planeRange(formPrism(f).region, f.lo)[0], z1: planeRange(formPrism(f).region, f.hi)[1] }] : []));
    const range = el.zRange ?? (spans.length === el.forms.length ? [Math.min(...spans.map((f) => f.z0)), Math.max(...spans.map((f) => f.z1))] : null);
    return [
      ...(range ? [E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(range[1]! - range[0]!)},$)`)] : []),
      ...(el.volume ? [E(`IFCQUANTITYVOLUME('Volume',$,$,${stepReal(el.volume / 1e9)},$)`)] : []),
    ];
  };
  /** 구성과 마감색마다 속성 묶음 하나를 여러 부재가 함께 쓴다 */
  const composed = new Map<string, { part?: string; finish?: string; products: string[] }>();
  const compose = (product: string, own?: PartRole, finish?: string, name?: string) => {
    const part = !own || own === 'none' ? undefined : isBuiltinPart(own) ? own.toUpperCase() : name;
    if (!part && !finish) return;
    const k = `${part ?? ''}|${finish ?? ''}`;
    const g = composed.get(k) ?? { part, finish, products: [] };
    composed.set(k, g);
    g.products.push(product);
  };

  // ── 벽: 유형(재료 레이어 묶음)과 위치선 ──
  const materials = new Map<string, string>();
  const material = (name: string) => {
    if (!materials.has(name)) materials.set(name, E(`IFCMATERIAL(${stepString(name)},$,$)`));
    return materials.get(name)!;
  };
  /** 재료 → 그 재료의 부재들. 벽 자체는 레이어 묶음(IfcMaterialLayerSetUsage)을 쓴다 */
  const made = new Map<string, string[]>();
  const wallRefs = new Map<GlobalId, string>();
  const useMaterial = (ref: string, name?: string) => {
    if (name) made.set(name, [...(made.get(name) ?? []), ref]);
  };
  const wallTypes = new Map<GlobalId, { ref: string; set: string; walls: string[]; usages: Map<string, { ref: string; walls: string[] }> }>();
  const wallTypeOf = (ty: WallInput['type'], as: 'IFCWALLTYPE' | 'IFCSLABTYPE' | 'IFCCOVERINGTYPE' = 'IFCWALLTYPE') => {
    let rec = wallTypes.get(ty.id);
    if (!rec) {
      // 공기로 채웠거나 비운 자리는 IsVentilated = 모름(.U.): 막힌 층이 아님
      const layers = ty.layers.map((l) => E(`IFCMATERIALLAYER(${material(l.name)},${stepLength(l.thickness)},${isHollow(l) ? '.U.' : '.F.'},${stepString(l.name)},$,$,$)`));
      const set = E(`IFCMATERIALLAYERSET((${layers.join(',')}),${stepString(ty.name)},$)`);
      const ref = E(`${as}(${G(ty.id)},$,${stepString(ty.name)},$,$,$,$,$,$,${as === 'IFCSLABTYPE' ? '.FLOOR.' : as === 'IFCCOVERINGTYPE' ? '.CEILING.' : '.NOTDEFINED.'})`);
      E(`IFCRELASSOCIATESMATERIAL(${G()},$,$,$,(${ref}),${set})`);
      wallTypes.set(ty.id, (rec = { ref, set, walls: [], usages: new Map() }));
    }
    return rec;
  };
  let axisContext = '';
  const wallAxis = ({ a, b, mid }: WallLine): string => {
    axisContext ||= E(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Axis','Model',*,*,*,*,${context},$,.GRAPH_VIEW.,$)`);
    const at = (p: Point2) => `(${real(p[0])},${real(p[1])})`;
    const curve = mid
      ? E(`IFCINDEXEDPOLYCURVE(${E(`IFCCARTESIANPOINTLIST2D((${[a, mid, b].map(at).join(',')}))`)},(IFCARCINDEX((1,2,3))),.F.)`)
      : E(`IFCPOLYLINE((${[a, b].map((p) => E(`IFCCARTESIANPOINT(${at(p)})`)).join(',')}))`);
    return E(`IFCSHAPEREPRESENTATION(${axisContext},'Axis','Curve2D',(${curve}))`);
  };
  const useWallType = (ref: string, w: WallInput) => {
    const ty = wallTypeOf(w.type);
    ty.walls.push(ref);
    const key = `${w.sense}:${w.offset}`;
    let u = ty.usages.get(key);
    if (!u) ty.usages.set(key, (u = { ref: E(`IFCMATERIALLAYERSETUSAGE(${ty.set},.AXIS2.,.${w.sense}.,${stepLength(w.offset)},$)`), walls: [] }));
    u.walls.push(ref);
  };
  const useFloorType = (ref: string, f: FloorInput) => {
    const ty = wallTypeOf(f.type, f.ceiling ? 'IFCCOVERINGTYPE' : 'IFCSLABTYPE');
    ty.walls.push(ref);
    let u = ty.usages.get('');
    if (!u) ty.usages.set('', (u = { ref: E(`IFCMATERIALLAYERSETUSAGE(${ty.set},.AXIS3.,.NEGATIVE.,${stepLength(f.ceiling?.thickness ?? 0)},$)`), walls: [] }));
    u.walls.push(ref);
  };
  /** 천장: 표준 물량(Qto_CoveringBaseQuantities)과 천장고·플레넘 */
  const ceilingData = (ref: string, f: FloorInput, volume: number) => {
    const q = E(`IFCELEMENTQUANTITY(${G()},$,'Qto_CoveringBaseQuantities',$,$,(${[E(`IFCQUANTITYLENGTH('Width',$,$,${stepLength(f.width)},$)`), E(`IFCQUANTITYAREA('GrossArea',$,$,${stepReal(f.gross / 1e6)},$)`), E(`IFCQUANTITYAREA('NetArea',$,$,${stepReal(f.net / 1e6)},$)`)].join(',')}))`);
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${ref}),${q})`);
    quantitySet(ref, [E(`IFCQUANTITYVOLUME('Volume',$,$,${stepReal(volume / 1e9)},$)`)]);
    const { height, plenum } = f.ceiling!;
    const props = [['CeilingHeight', height] as const, ...(plenum === undefined ? [] : [['PlenumHeight', plenum] as const])].map(([k, v]) => E(`IFCPROPERTYSINGLEVALUE('${k}',$,IFCLENGTHMEASURE(${stepLength(v)}),$)`));
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${ref}),${E(`IFCPROPERTYSET(${G()},$,'OpenBIM_Ceiling',$,(${props.join(',')}))`)})`);
  };
  const floorQuantities = (ref: string, f: FloorInput, volume: number) => {
    const q = E(
      `IFCELEMENTQUANTITY(${G()},$,'Qto_SlabBaseQuantities',$,$,(${[
        E(`IFCQUANTITYLENGTH('Width',$,$,${stepLength(f.width)},$)`),
        E(`IFCQUANTITYLENGTH('Perimeter',$,$,${stepLength(f.perimeter)},$)`),
        E(`IFCQUANTITYAREA('GrossArea',$,$,${stepReal(f.gross / 1e6)},$)`),
        E(`IFCQUANTITYAREA('NetArea',$,$,${stepReal(f.net / 1e6)},$)`),
        E(`IFCQUANTITYVOLUME('GrossVolume',$,$,${stepReal(f.grossVolume / 1e9)},$)`),
        E(`IFCQUANTITYVOLUME('NetVolume',$,$,${stepReal(volume / 1e9)},$)`),
      ].join(',')}))`,
    );
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${ref}),${q})`);
  };
  const wallQuantities = (ref: string, w: WallInput, volume: number) => {
    const q = E(
      `IFCELEMENTQUANTITY(${G()},$,'Qto_WallBaseQuantities',$,$,(${[
        E(`IFCQUANTITYLENGTH('Length',$,$,${stepLength(w.length)},$)`),
        E(`IFCQUANTITYLENGTH('Width',$,$,${stepLength(w.width)},$)`),
        E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(w.height)},$)`),
        E(`IFCQUANTITYAREA('GrossSideArea',$,$,${stepReal((w.length * w.height) / 1e6)},$)`),
        ...(Math.abs(w.netSide - w.length * w.height) > 1 ? [E(`IFCQUANTITYAREA('NetSideArea',$,$,${stepReal(w.netSide / 1e6)},$)`)] : []),
        E(`IFCQUANTITYVOLUME('NetVolume',$,$,${stepReal(volume / 1e9)},$)`),
      ].join(',')}))`,
    );
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${ref}),${q})`);
  };

  const hosts = new Map<GlobalId, { pl: string; el: ExtrusionInput }>();
  for (const el of elements) {
    if (el.opening) continue; // 벽을 다 쓴 뒤에
    const st = storeyOf(el.levelId);
    const w = el.wall;
    const elPl = placement(st.pl, el.baseElevation - st.elevation, w?.origin, w?.dir); // 레벨 기준 = 기준 간격띄우기
    if (w && el.globalId) hosts.set(el.globalId, { pl: elPl, el });
    const proxyOf = (shape: string) => {
      if (el.floor) {
        const ref = E(`${el.floor.ceiling ? 'IFCCOVERING' : 'IFCSLAB'}(${G(el.globalId)},$,${stepString(el.name)},$,$,${elPl},${shape},$,${el.floor.ceiling ? '.CEILING.' : '.FLOOR.'})`);
        if (el.globalId) wallRefs.set(el.globalId, ref);
        useFloorType(ref, el.floor);
        (el.floor.ceiling ? ceilingData : floorQuantities)(ref, el.floor, el.volume ?? 0);
        return ref;
      }
      if (!w) return E(`IFCBUILDINGELEMENTPROXY(${G(el.globalId)},$,${stepString(el.name)},$,$,${elPl},${shape},$,.ELEMENT.)`);
      const ref = E(`IFCWALL(${G(el.globalId)},$,${stepString(el.name)},$,$,${elPl},${shape},$,.NOTDEFINED.)`);
      if (el.globalId) wallRefs.set(el.globalId, ref);
      useWallType(ref, w);
      wallQuantities(ref, w, el.volume ?? 0);
      return ref;
    };
    if ((w || el.floor) && el.forms) {
      const ref = proxyOf(bodyShape({ forms: el.forms, style: el.style, separate: true }, el.name, w ? [wallAxis(w.line)] : []));
      compose(ref, el.part, el.finish, el.partName);
      st.products.push(ref);
      continue;
    }
    if (el.parts) {
      const proxy = proxyOf(w ? E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${wallAxis(w.line)}))`) : '$');
      const parts = el.parts.map((p) => {
        const role = isBuiltinPart(p.part) ? t(`part.${p.part}`) : (p.partName ?? '');
        const name = `${el.name} - ${role}${p.key && p.material ? ` - ${p.material}` : ''}${p.key && p.finish ? ` - ${p.finish}` : ''}`;
        const id = el.globalId ? derivedGlobalId(el.globalId, p.part, ...(p.key ? [p.key] : [])) : undefined;
        const ref = E(`IFCBUILDINGELEMENTPART(${G(id)},$,${stepString(name)},$,${stepString(role)},${placement(elPl)},${bodyShape(p, name)},$,.USERDEFINED.)`);
        quantitySet(ref, bodyQuantities(p));
        compose(ref, p.part, p.finish, p.partName);
        useMaterial(ref, p.material);
        return ref;
      });
      E(`IFCRELAGGREGATES(${G()},$,$,$,${proxy},(${parts.join(',')}))`);
      if (el.volume && !w && !el.floor) quantitySet(proxy, [E(`IFCQUANTITYVOLUME('Volume',$,$,${stepReal(el.volume / 1e9)},$)`)]);
      st.products.push(proxy);
      continue;
    }
    const forms: readonly SolidForm[] = el.forms ?? [{ void: false, profile: { outer: el.profile, arcs: el.arcs, holes: el.holes }, z0: 0, z1: el.height }];
    const proxy = proxyOf(bodyShape({ ...el, forms }, el.name));
    if (el.forms) quantitySet(proxy, bodyQuantities({ ...el, forms }));
    else {
      const area = Math.abs(profileArea({ outer: el.profile, arcs: el.arcs, holes: el.holes })) / 1e6; // m² (호 포함 정확값, 구멍 뺀 순면적)
      quantitySet(proxy, [
        E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(el.height)},$)`),
        E(`IFCQUANTITYAREA('FootprintArea',$,$,${stepReal(area)},$)`),
        E(`IFCQUANTITYVOLUME('Volume',$,$,${stepReal((area * el.height) / 1000)},$)`),
      ]);
    }
    compose(proxy, el.part, el.finish, el.partName);
    useMaterial(proxy, el.material);
    st.products.push(proxy);
  }
  // ── 문·창: 벽 ←(IfcRelVoidsElement)— 개구부 ←(IfcRelFillsElement)— 문·창 ──
  const openingTypes = new Map<GlobalId, { ref: string; items: string[] }>();
  const constituents = new Map<string, { ref: string; items: string[] }>();
  let referenceContext = '';
  /** 문·창 하나 (또는 구멍만 있는 개구부의 치수와 값) */
  const write = (o: OpeningProduct & { readonly through?: readonly [number, number] }, x: { readonly id: GlobalId; readonly name: string; readonly forms: readonly SolidForm[] }, own: string, hole: string, levelId: GlobalId | undefined): void => {
    const door = o.category === 'door';
    const only = o.category === 'opening'; // 구멍만: 개구부 자체가 그 요소다. 공간(층)에는 넣지 않는다
    const depth = o.through ? o.through[1] - o.through[0] : 0;
    const shape = x.forms.length ? bodyShape({ forms: x.forms, formStyles: o.formStyles, separate: true, ...(o.sweepMeshes ? { sweepMeshes: o.sweepMeshes } : {}) }, x.name) : '$';
    const plain = PLAIN[o.category];
    const common = `${G(x.id)},$,${stepString(x.name)},$,${stepString(o.type.name)},${own},${shape},$`;
    const ref = only ? hole : plain ? E(`${plain.cls}(${common},.NOTDEFINED.)`) : E(`${door ? 'IFCDOOR' : 'IFCWINDOW'}(${common},${stepLength(o.height)},${stepLength(o.width)},${door ? '.DOOR.' : '.WINDOW.'},.NOTDEFINED.,$)`);
    if (hole && !only) E(`IFCRELFILLSELEMENT(${G()},$,$,$,${hole},${ref})`);
    if (!only) {
      storeyOf(levelId).products.push(ref);
      let ty = openingTypes.get(o.type.id);
      if (!ty) openingTypes.set(o.type.id, (ty = { ref: plain ? E(`${plain.cls}TYPE(${G(o.type.id)},$,${stepString(o.type.name)},$,$,$,$,$,$,${plain.type})`) : E(`${door ? 'IFCDOORTYPE' : 'IFCWINDOWTYPE'}(${G(o.type.id)},$,${stepString(o.type.name)},$,$,$,$,$,$,${door ? '.DOOR.' : '.WINDOW.'},.NOTDEFINED.,.F.,$)`), items: [] }));
      ty.items.push(ref);
    }
    if (o.materials.length) {
      const key = JSON.stringify(o.materials);
      let set = constituents.get(key);
      if (!set) constituents.set(key, (set = { ref: E(`IFCMATERIALCONSTITUENTSET(${stepString(o.materials.join(' + '))},$,(${o.materials.map((m) => E(`IFCMATERIALCONSTITUENT(${stepString(m)},$,${material(m)},$,$)`)).join(',')}))`), items: [] }));
      set.items.push(ref);
    }
    // 가구·계단 등은 표준 물량 묶음에 맞는 값을 아직 셈하지 않는다. 난간은 길이만
    const q = plain ? (o.category === 'railing' ? E(`IFCELEMENTQUANTITY(${G()},$,'Qto_RailingBaseQuantities',$,$,(${E(`IFCQUANTITYLENGTH('Length',$,$,${stepLength(o.width)},$)`)}))`) : '') : E(
      `IFCELEMENTQUANTITY(${G()},$,'${only ? 'Qto_OpeningElementBaseQuantities' : door ? 'Qto_DoorBaseQuantities' : 'Qto_WindowBaseQuantities'}',$,$,(${[
        E(`IFCQUANTITYLENGTH('Width',$,$,${stepLength(o.width)},$)`),
        E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(o.height)},$)`),
        ...(only ? [E(`IFCQUANTITYLENGTH('Depth',$,$,${stepLength(depth)},$)`)] : [E(`IFCQUANTITYLENGTH('Perimeter',$,$,${stepLength(2 * (o.width + o.height))},$)`)]),
        E(`IFCQUANTITYAREA('Area',$,$,${stepReal((o.width * o.height) / 1e6)},$)`),
      ].join(',')}))`,
    );
    if (q) E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${ref}),${q})`);
    const props = o.props.map((p) => {
      const v = p.kind === 'length' ? `IFCLENGTHMEASURE(${stepLength(Number(p.value))})` : p.kind === 'number' ? `IFCREAL(${stepReal(Number(p.value))})` : p.kind === 'boolean' ? `IFCBOOLEAN(${p.value ? '.T.' : '.F.'})` : `IFCTEXT(${stepString(String(p.value))})`;
      return E(`IFCPROPERTYSINGLEVALUE(${stepString(p.name)},$,${v},$)`);
    });
    if (props.length) E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${ref}),${E(`IFCPROPERTYSET(${G()},$,'OpenBIM_Family',$,(${props.join(',')}))`)})`);
  };
  for (const el of elements) {
    const o = el.opening;
    const host = o?.hostId ? hosts.get(o.hostId) : undefined;
    if (!o || (o.hostId && !host) || !el.globalId) continue;
    let hole = '';
    let base: string;
    if (host) {
      const w = host.el.wall!;
      // 개구부는 벽의 좌표계에, 문·창은 개구부의 좌표계에 놓는다
      const [dx, dy] = [o.origin[0] - w.origin[0], o.origin[1] - w.origin[1]];
      const [c, s] = w.dir;
      const holePl = placement(host.pl, el.baseElevation - host.el.baseElevation, [dx * c + dy * s, dy * c - dx * s], [o.dir[0] * c + o.dir[1] * s, o.dir[1] * c - o.dir[0] * s]);
      // 벽의 형상은 이미 뚫려 있다 → 개구부의 형상은 Body가 아니라 Reference (IFC4 IfcOpeningElement)
      referenceContext ||= E(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Reference','Model',*,*,*,*,${context},$,.MODEL_VIEW.,$)`);
      const [y0, y1] = o.through;
      const [x0, z0, x1, z1] = o.hole ?? [-o.width / 2, 0, o.width / 2, o.height];
      const box = extruded({ outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }, z0, z1);
      const holeShape = E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${E(`IFCSHAPEREPRESENTATION(${referenceContext},'Reference','SweptSolid',(${box}))`)}))`);
      const bare = o.category === 'opening';
      hole = E(`IFCOPENINGELEMENT(${G(bare ? el.globalId : derivedGlobalId(el.globalId, 'opening'))},$,${stepString(bare ? el.name : `${el.name} - ${t('ifc.opening')}`)},$,${bare ? stepString(o.type.name) : '$'},${holePl},${holeShape},$,.OPENING.)`);
      E(`IFCRELVOIDSELEMENT(${G()},$,$,$,${wallRefs.get(o.hostId!)!},${hole})`);
      base = holePl;
    } else base = placement(storeyOf(el.levelId).pl, el.baseElevation - storeyOf(el.levelId).elevation, o.origin, o.dir);
    write(o, { id: el.globalId, name: el.name, forms: el.forms ?? [] }, placement(base), hole, el.levelId);
    for (const s of o.shared ?? []) write(s, s, placement(base, s.at[2], [s.at[0], s.at[1]], s.angle ? [Math.cos((s.angle * Math.PI) / 180), Math.sin((s.angle * Math.PI) / 180)] : undefined), hole, el.levelId);
  }
  for (const ty of openingTypes.values()) E(`IFCRELDEFINESBYTYPE(${G()},$,$,$,(${ty.items.join(',')}),${ty.ref})`);
  for (const set of constituents.values()) E(`IFCRELASSOCIATESMATERIAL(${G()},$,$,$,(${set.items.join(',')}),${set.ref})`);

  const place = { a: '.ATSTART.', b: '.ATEND.', mid: '.ATPATH.' };
  for (const x of options.joins ?? []) {
    const [a, b] = [wallRefs.get(x.relating), wallRefs.get(x.related)];
    if (a && b && !x.at) E(`IFCRELCONNECTSELEMENTS(${G(x.id)},$,$,$,$,${a},${b})`);
    else if (a && b && x.at) E(`IFCRELCONNECTSPATHELEMENTS(${G(x.id)},$,$,$,$,${a},${b},(),(),${place[x.at[1]]},${place[x.at[0]]})`);
  }
  for (const [name, refs] of made) E(`IFCRELASSOCIATESMATERIAL(${G()},$,$,$,(${refs.join(',')}),${material(name)})`);
  for (const ty of wallTypes.values()) {
    E(`IFCRELDEFINESBYTYPE(${G()},$,$,$,(${ty.walls.join(',')}),${ty.ref})`);
    for (const u of ty.usages.values()) E(`IFCRELASSOCIATESMATERIAL(${G()},$,$,$,(${u.walls.join(',')}),${u.ref})`);
  }
  for (const { part, finish, products } of composed.values()) {
    const props = [
      ...(part ? [E(`IFCPROPERTYSINGLEVALUE('Composition',$,IFCLABEL(${stepString(part)}),$)`)] : []),
      ...(finish ? [E(`IFCPROPERTYSINGLEVALUE('Finish',$,IFCLABEL(${stepString(finish)}),$)`)] : []),
    ];
    const pset = E(`IFCPROPERTYSET(${G()},$,'OpenBIM_Identity',$,(${props.join(',')}))`);
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${products.join(',')}),${pset})`);
  }
  // ── 실: 레벨 ←(IfcRelAggregates)— IfcSpace ──
  const inside = new Map<string, string[]>();
  for (const s of options.spaces ?? []) {
    const st = storeyOf(s.levelId);
    const shape = s.shape ? E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${E(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${extruded(s.shape.profile, 0, s.shape.height)}))`)}))`) : '$';
    const ref = E(`IFCSPACE(${G(s.id)},$,${stepString(s.number ?? s.name)},$,$,${placement(st.pl)},${shape},${stepString(s.name)},.ELEMENT.,.SPACE.,$)`);
    inside.set(st.ref, [...(inside.get(st.ref) ?? []), ref]);
    if (s.shape) {
      const q = E(`IFCELEMENTQUANTITY(${G()},$,'Qto_SpaceBaseQuantities',$,$,(${[
        E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(s.shape.height)},$)`),
        E(`IFCQUANTITYLENGTH('NetPerimeter',$,$,${stepLength(s.shape.perimeter)},$)`),
        E(`IFCQUANTITYAREA('NetFloorArea',$,$,${stepReal(s.shape.net / 1e6)},$)`),
        E(`IFCQUANTITYVOLUME('NetVolume',$,$,${stepReal((s.shape.net * s.shape.height) / 1e9)},$)`),
      ].join(',')}))`);
      E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${ref}),${q})`);
    }
    const props = [
      E(`IFCPROPERTYSINGLEVALUE('Use',$,IFCLABEL(${stepString(s.use)}),$)`),
      E(`IFCPROPERTYSINGLEVALUE('HabitableRoom',$,IFCBOOLEAN(${s.habitable ? '.T.' : '.F.'}),$)`),
      // 건축법의 선으로 잰 면적. 표준 물량에는 맞는 자리가 없다 (GrossFloorArea는 실 안의 기둥과 벽까지라는 다른 뜻)
      ...(s.shape ? [E(`IFCPROPERTYSINGLEVALUE('LegalFloorArea',$,IFCAREAMEASURE(${stepReal(s.shape.legal / 1e6)}),$)`), E(`IFCPROPERTYSINGLEVALUE('CountedInFloorArea',$,IFCBOOLEAN(${s.counted ? '.T.' : '.F.'}),$)`)] : []),
    ];
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${ref}),${E(`IFCPROPERTYSET(${G()},$,'OpenBIM_Space',$,(${props.join(',')}))`)})`);
  }
  for (const [storey, refs] of inside) E(`IFCRELAGGREGATES(${G()},$,$,$,${storey},(${refs.join(',')}))`);
  for (const s of storeys) {
    if (s.products.length) E(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${G()},$,$,$,(${s.products.join(',')}),${s.ref})`);
  }

  const timestamp = options.timestamp ?? new Date().toISOString().slice(0, 19);
  return [
    'ISO-10303-21;',
    'HEADER;',
    // 불리언 트리(CSG)는 Reference View에 없어서 그때는 Design Transfer View로 표시
    `FILE_DESCRIPTION(('ViewDefinition [${usesCsg ? 'DesignTransferView_V1.0' : 'ReferenceView_V1.2'}]'),'2;1');`,
    `FILE_NAME(${stepString(options.fileName)},'${timestamp}',(${stepString(options.author ?? '')}),(''),'BIMBLY','BIMBLY','');`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
}

/**
 * 프로파일 외곽선. 직선뿐이면 IfcPolyline, 호가 있으면 IfcIndexedPolyCurve
 * (직선 = IfcLineIndex(시작, 끝), 호 = IfcArcIndex(시작, 중간, 끝) — 저장한 세 점을 그대로 쓴다).
 */
function profileCurve(E: (body: string) => string, given: ProfileRing): string {
  // 스플라인은 접하는 호의 연속으로. 이음점은 사용자가 찍은 점이 아니라 계산한 점이라 반올림하지 않는다
  const ring = plainProfile(given);
  const exact = !!given.splines;
  const pts = ring.outer;
  const arcs = new Map((ring.arcs ?? []).map((a) => [a.edge, a.mid] as const));
  if (arcs.size === 0) {
    const ids = pts.map(([x, y]) => E(`IFCCARTESIANPOINT((${stepLength(x)},${stepLength(y)}))`));
    return E(`IFCPOLYLINE((${[...ids, ids[0]].join(',')}))`);
  }
  const coords: string[] = [];
  const addMid = (p: Point2) => coords.push(`(${stepReal(p[0])},${stepReal(p[1])})`);
  // 꼭짓점은 입력 정밀도(0.01 mm), 호 중간점은 작도점이라 유효숫자 12자리
  const add = (p: Point2) => (exact ? addMid(p) : coords.push(`(${stepLength(p[0])},${stepLength(p[1])})`));
  const segments: string[] = [];
  let current = add(pts[0]!);
  for (let i = 0; i < pts.length; i++) {
    const last = i === pts.length - 1;
    const mid = arcs.get(i);
    if (mid) {
      const m = addMid(mid);
      const end = last ? 1 : add(pts[i + 1]!);
      segments.push(`IFCARCINDEX((${current},${m},${end}))`);
      current = end;
    } else {
      const end = last ? 1 : add(pts[i + 1]!);
      segments.push(`IFCLINEINDEX((${current},${end}))`);
      current = end;
    }
  }
  const list = E(`IFCCARTESIANPOINTLIST2D((${coords.join(',')}))`);
  return E(`IFCINDEXEDPOLYCURVE(${list},(${segments.join(',')}),.F.)`);
}
