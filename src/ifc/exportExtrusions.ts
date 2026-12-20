// STEP 01 프로토타입의 IFC4 내보내기를 옮긴 것.
// 작업 7(IFC 내보내기 이식)에서 새 데이터 모델 기반으로 교체된다. 지금은 CI의 IFC 검증 파이프라인을 세우는 용도.
import { newGlobalId, type GlobalId } from '../model/globalId';
import { profileArea, reverseRing } from '../model/profile';
import type { Point2, ProfileArc, ProfileRing } from '../model/types';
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

  for (const el of elements) {
    const st = storeyOf(el.levelId);
    const outerCurve = profileCurve(E, { outer: el.profile, arcs: el.arcs });
    // 구멍은 관례대로 시계 방향(바깥과 반대)으로 쓴다
    const profile = el.holes?.length
      ? E(`IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,${outerCurve},(${el.holes.map((h) => profileCurve(E, reverseRing(h))).join(',')}))`)
      : E(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${outerCurve})`);
    const position = E(`IFCAXIS2PLACEMENT3D(${origin},$,$)`);
    const solid = E(`IFCEXTRUDEDAREASOLID(${profile},${position},${dirZ},${stepLength(el.height)})`);
    E(`IFCSTYLEDITEM(${solid},(${style}),$)`);
    const rep = E(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solid}))`);
    const shape = E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
    const elPl = placement(st.pl, el.baseElevation - st.elevation); // 레벨 기준 = 기준 간격띄우기
    const proxy = E(
      `IFCBUILDINGELEMENTPROXY(${G(el.globalId)},$,${stepString(el.name)},$,$,${elPl},${shape},$,.ELEMENT.)`,
    );
    const area = Math.abs(profileArea({ outer: el.profile, arcs: el.arcs, holes: el.holes })) / 1e6; // m² (호 포함 정확값, 구멍 뺀 순면적)
    const volume = (area * el.height) / 1000; // m³
    const quantities = E(
      `IFCELEMENTQUANTITY(${G()},$,'OpenBIM_BaseQuantities',$,$,(${[
        E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(el.height)},$)`),
        E(`IFCQUANTITYAREA('FootprintArea',$,$,${stepReal(area)},$)`),
        E(`IFCQUANTITYVOLUME('Volume',$,$,${stepReal(volume)},$)`),
      ].join(',')}))`,
    );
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
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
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
