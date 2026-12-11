// STEP 01 프로토타입의 IFC4 내보내기를 옮긴 것.
// 작업 7(IFC 내보내기 이식)에서 새 데이터 모델 기반으로 교체된다. 지금은 CI의 IFC 검증 파이프라인을 세우는 용도.
import { newGlobalId, type GlobalId } from '../model/globalId';
import { stepLength, stepReal, stepString } from './step';

export type Point2 = readonly [number, number];

export interface ExtrusionInput {
  globalId?: GlobalId;
  name: string;
  /** 반시계 방향 닫힌 다각형 (마지막 점은 첫 점과 다르게) */
  profile: readonly Point2[];
  /** 레벨 기준 Z (mm) */
  baseElevation: number;
  height: number;
}

export interface ExportOptions {
  projectName: string;
  fileName: string;
  author?: string;
  /** 테스트용: 파일 타임스탬프 고정 */
  timestamp?: string;
}

export function polygonArea(points: readonly Point2[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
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
  const storeyPl = placement(buildingPl);
  const storey = E(`IFCBUILDINGSTOREY(${G()},$,'Level 1',$,$,${storeyPl},$,$,.ELEMENT.,0.)`);
  E(`IFCRELAGGREGATES(${G()},$,$,$,${project},(${site}))`);
  E(`IFCRELAGGREGATES(${G()},$,$,$,${site},(${building}))`);
  E(`IFCRELAGGREGATES(${G()},$,$,$,${building},(${storey}))`);

  const colour = E('IFCCOLOURRGB($,0.82,0.82,0.82)');
  const shading = E(`IFCSURFACESTYLESHADING(${colour},0.)`);
  const style = E(`IFCSURFACESTYLE('Default',.BOTH.,(${shading}))`);

  const products: string[] = [];
  for (const el of elements) {
    const pointIds = el.profile.map(([x, y]) => E(`IFCCARTESIANPOINT((${stepLength(x)},${stepLength(y)}))`));
    const polyline = E(`IFCPOLYLINE((${[...pointIds, pointIds[0]].join(',')}))`);
    const profile = E(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${polyline})`);
    const position = E(`IFCAXIS2PLACEMENT3D(${origin},$,$)`);
    const solid = E(`IFCEXTRUDEDAREASOLID(${profile},${position},${dirZ},${stepLength(el.height)})`);
    E(`IFCSTYLEDITEM(${solid},(${style}),$)`);
    const rep = E(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solid}))`);
    const shape = E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
    const elPl = placement(storeyPl, el.baseElevation);
    const proxy = E(
      `IFCBUILDINGELEMENTPROXY(${G(el.globalId)},$,${stepString(el.name)},$,$,${elPl},${shape},$,.ELEMENT.)`,
    );
    const area = Math.abs(polygonArea(el.profile)) / 1e6; // m²
    const volume = (area * el.height) / 1000; // m³
    const quantities = E(
      `IFCELEMENTQUANTITY(${G()},$,'OpenBIM_BaseQuantities',$,$,(${[
        E(`IFCQUANTITYLENGTH('Height',$,$,${stepLength(el.height)},$)`),
        E(`IFCQUANTITYAREA('FootprintArea',$,$,${stepReal(area)},$)`),
        E(`IFCQUANTITYVOLUME('Volume',$,$,${stepReal(volume)},$)`),
      ].join(',')}))`,
    );
    E(`IFCRELDEFINESBYPROPERTIES(${G()},$,$,$,(${proxy}),${quantities})`);
    products.push(proxy);
  }
  if (products.length) {
    E(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${G()},$,$,$,(${products.join(',')}),${storey})`);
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
