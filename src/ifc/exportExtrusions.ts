// STEP 01 프로토타입의 IFC4 내보내기를 옮긴 것.
// 작업 7(IFC 내보내기 이식)에서 새 데이터 모델 기반으로 교체된다. 지금은 CI의 IFC 검증 파이프라인을 세우는 용도.
import { newGlobalId, type GlobalId } from '../model/globalId';
import { profileArea, reverseRing } from '../model/profile';
import type { Point2, Profile, ProfileArc, ProfileRing } from '../model/types';
import { stepLength, stepReal, stepString } from './step';

export type { Point2 };

export interface ExtrusionInput {
  globalId?: GlobalId;
  name: string;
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
  forms?: readonly { void: boolean; profile: Profile; z0: number; z1: number }[];
  /** 체적 (mm³). 인플레이스는 형상 커널이 계산한 값을 넣는다. 없으면 Volume 물량을 쓰지 않음 */
  volume?: number;
}

export interface ExportOptions {
  projectName: string;
  fileName: string;
  author?: string;
  /** 테스트용: 파일 타임스탬프 고정 */
  timestamp?: string;
  /** 레벨 → IfcBuildingStorey (GlobalId 그대로). 없으면 'Level 1'(0) 하나 */
  levels?: readonly ExportLevel[];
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
  const context = E(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${wcs},$)`);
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

  const placement = (relativeTo: string | null, z = 0) => {
    const point = z ? P3(0, 0, z) : origin;
    const axis = E(`IFCAXIS2PLACEMENT3D(${point},$,$)`);
    return E(`IFCLOCALPLACEMENT(${relativeTo ?? '$'},${axis})`);
  };
  const sitePl = placement(null);
  const site = E(`IFCSITE(${G()},$,'Site',$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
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

  const colour = E('IFCCOLOURRGB($,0.82,0.82,0.82)');
  const shading = E(`IFCSURFACESTYLESHADING(${colour},0.)`);
  const style = E(`IFCSURFACESTYLE('Default',.BOTH.,(${shading}))`);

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

  for (const el of elements) {
    const st = storeyOf(el.levelId);
    const forms = el.forms ?? [{ void: false, profile: { outer: el.profile, arcs: el.arcs, holes: el.holes }, z0: 0, z1: el.height }];
    const solids = forms.filter((f) => !f.void).map((f) => extruded(f.profile, f.z0, f.z1));
    const voids = forms.filter((f) => f.void).map((f) => extruded(f.profile, f.z0, f.z1));
    // 솔리드 하나 = SweptSolid, 여럿이거나 보이드가 있으면 불리언 트리(CSG): 솔리드 합치기 → 보이드 빼기
    let item = solids[0]!;
    for (const s of solids.slice(1)) item = E(`IFCBOOLEANRESULT(.UNION.,${item},${s})`);
    for (const v of voids) item = E(`IFCBOOLEANRESULT(.DIFFERENCE.,${item},${v})`);
    const csg = item !== solids[0];
    usesCsg ||= csg;
    E(`IFCSTYLEDITEM(${item},(${style}),$)`);
    const rep = E(`IFCSHAPEREPRESENTATION(${body},'Body',${csg ? "'CSG'" : "'SweptSolid'"},(${item}))`);
    const shape = E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
    const elPl = placement(st.pl, el.baseElevation - st.elevation); // 레벨 기준 = 기준 간격띄우기
    const proxy = E(
      `IFCBUILDINGELEMENTPROXY(${G(el.globalId)},$,${stepString(el.name)},$,$,${elPl},${shape},$,.ELEMENT.)`,
    );
    const qs: string[] = [];
    if (!el.forms) {
      const area = Math.abs(profileArea({ outer: el.profile, arcs: el.arcs, holes: el.holes })) / 1e6; // m² (호 포함 정확값, 구멍 뺀 순면적)
      qs.push(
        E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(el.height)},$)`),
        E(`IFCQUANTITYAREA('FootprintArea',$,$,${stepReal(area)},$)`),
        E(`IFCQUANTITYVOLUME('Volume',$,$,${stepReal((area * el.height) / 1000)},$)`),
      );
    } else {
      // 인플레이스: 높이 = 형상들의 위·아래 범위, 체적 = 형상 커널의 불리언 결과
      const z0 = Math.min(...forms.map((f) => f.z0));
      const z1 = Math.max(...forms.map((f) => f.z1));
      qs.push(E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(z1 - z0)},$)`));
      if (el.volume !== undefined) qs.push(E(`IFCQUANTITYVOLUME('Volume',$,$,${stepReal(el.volume / 1e9)},$)`));
    }
    const quantities = E(`IFCELEMENTQUANTITY(${G()},$,'OpenBIM_BaseQuantities',$,$,(${qs.join(',')}))`);
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${proxy}),${quantities})`);
    st.products.push(proxy);
  }
  for (const s of storeys) {
    if (s.products.length) E(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${G()},$,$,$,(${s.products.join(',')}),${s.ref})`);
  }

  const timestamp = options.timestamp ?? new Date().toISOString().slice(0, 19);
  return [
    'ISO-10303-21;',
    'HEADER;',
    // 불리언 트리(CSG)는 Reference View에 없어서 그때는 Design Transfer View로 표시
    `FILE_DESCRIPTION(('ViewDefinition [${usesCsg ? 'DesignTransferView_V1.0' : 'ReferenceView_V1.2'}]'),'2;1');`,
    `FILE_NAME(${stepString(options.fileName)},'${timestamp}',(${stepString(options.author ?? '')}),(''),'OpenBIM-KR','OpenBIM-KR','');`,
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
function profileCurve(E: (body: string) => string, ring: ProfileRing): string {
  const pts = ring.outer;
  const arcs = new Map((ring.arcs ?? []).map((a) => [a.edge, a.mid] as const));
  if (arcs.size === 0) {
    const ids = pts.map(([x, y]) => E(`IFCCARTESIANPOINT((${stepLength(x)},${stepLength(y)}))`));
    return E(`IFCPOLYLINE((${[...ids, ids[0]].join(',')}))`);
  }
  const coords: string[] = [];
  // 꼭짓점은 입력 정밀도(0.01 mm), 호 중간점은 작도점이라 유효숫자 12자리
  const add = (p: Point2) => coords.push(`(${stepLength(p[0])},${stepLength(p[1])})`);
  const addMid = (p: Point2) => coords.push(`(${stepReal(p[0])},${stepReal(p[1])})`);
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
