// 데이터 모델로 샘플을 만들고 IFC로 써서 tests/ifc/out/에 둔다. CI에서 scripts/validate_ifc.py가 이 파일을 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { circleLoop } from '../../src/geometry/sketch2d';
import { addEntities, createEmptyModel, newExtrusion, newLevel } from '../../src/model/factory';
import { loopToProfile } from '../../src/model/profile';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import { hasErrors, validateModel } from '../../src/model/validate';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');

describe('샘플 IFC', () => {
  it('두 레벨에 익스트루전 일곱 개(호·구멍 포함)를 만들어 IFC4로 쓴다', () => {
    const registry = createDefaultRegistry();
    let doc = createEmptyModel({ projectName: '샘플 프로젝트' });
    const q0 = new ModelQuery(doc);
    const level1 = q0.levels()[0]!;
    const building = q0.all('building')[0]!;
    const type = q0.all('type')[0]!;
    const level2Entities = newLevel({ buildingId: building.id, name: '레벨 2', elevation: 3600 });
    doc = addEntities(doc, level2Entities);
    const level2Id = level2Entities[0]!.id;
    doc = addEntities(doc, [
      ...newExtrusion({ levelId: level1.id, typeId: type.id, profile: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]], height: 3000, name: '익스트루전 상자' }),
      ...newExtrusion({
        levelId: level1.id,
        profile: [[8000, 0], [12000, 0], [12000, 1500.25], [9500, 1500.25], [9500, 5000], [8000, 5000]],
        height: 2400.5,
        name: 'L자 매스',
      }),
      ...newExtrusion({ levelId: level2Id, typeId: type.id, profile: [[0, 0], [3000, 0], [3000, 3000], [0, 3000]], height: 2000, baseOffset: 150 }),
      // 원기둥 (반원 호 두 개)
      ...newExtrusion({ levelId: level1.id, ...circleProfile(), height: 3000, name: '원기둥' }),
      // D자형: 직선 셋 + 호 하나
      ...newExtrusion({
        levelId: level2Id,
        profile: [[4000, 0], [8000, 0], [8000, 3000], [4000, 3000]],
        arcs: [{ edge: 1, mid: [9500, 1500] }],
        height: 2000,
        name: 'D자 매스',
      }),
      // 구멍 둘(사각 + 원) 뚫린 판: 순면적 = 4000×3000 − 1000×1000 − π·500²
      ...newExtrusion({
        levelId: level1.id,
        profile: [[14000, 0], [18000, 0], [18000, 3000], [14000, 3000]],
        holes: [{ profile: [[14500, 500], [15500, 500], [15500, 1500], [14500, 1500]] }, circleHole([17000, 1500], 500)],
        height: 200,
        name: '구멍 뚫린 판',
      }),
      // 고리: 원 안의 원
      ...newExtrusion({ levelId: level2Id, ...circleProfile([-4000, 2000], 1500), holes: [circleHole([-4000, 2000], 1000)], height: 1000, name: '고리' }),
    ]);
    expect(hasErrors(validateModel(doc, registry))).toBe(false);

    const inputs = extrusionInputsFromModel(doc, registry);
    expect(inputs.map((i) => i.baseElevation).sort((a, b) => a - b)).toEqual([0, 0, 0, 0, 3600, 3600, 3750]);
    const ifc = exportExtrusionsIfc(inputs, { projectName: '샘플 프로젝트', fileName: 'sample.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc) });
    // 레벨마다 IfcBuildingStorey (모델 GlobalId 그대로), 요소는 소속 레벨에
    expect(ifc.match(/IFCBUILDINGSTOREY\(/g)).toHaveLength(2);
    expect(ifc).toContain(`IFCBUILDINGSTOREY('${level2Id}',$,'\\X2\\B808BCA8\\X0\\ 2',$,$,`);
    expect(ifc.match(/IFCRELCONTAINEDINSPATIALSTRUCTURE\(/g)).toHaveLength(2);
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'))");
    expect(ifc.match(/IFCBUILDINGELEMENTPROXY\(/g)).toHaveLength(7);
    expect(ifc.match(/IFCARCINDEX\(/g)).toHaveLength(9);
    expect(ifc.match(/IFCINDEXEDPOLYCURVE\(/g)).toHaveLength(5);
    expect(ifc.match(/IFCARBITRARYPROFILEDEFWITHVOIDS\(/g)).toHaveLength(2);
    expect(ifc).toContain(`IFCQUANTITYAREA('FootprintArea',$,$,${(12 - 1 - Math.PI * 0.25).toPrecision(12).replace(/0+$/, '')}`);
    for (const input of inputs) expect(ifc).toContain(`'${input.globalId}'`); // GlobalId가 IFC까지 유지
    expect(ifc).not.toMatch(/[^\x00-\x7f]/); // 한글은 모두 인코딩되어야 한다
    mkdirSync(outDir, { recursive: true });
    writeFileSync(resolve(outDir, 'sample.ifc'), ifc);
  });
});

function circleProfile(c: [number, number] = [-4000, 2000], r = 1000) {
  const p = loopToProfile(circleLoop(c, r));
  return { profile: p.outer, arcs: p.arcs };
}

const circleHole = (c: [number, number], r: number) => circleProfile(c, r);
