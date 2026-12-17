// 데이터 모델로 샘플을 만들고 IFC로 써서 tests/ifc/out/에 둔다. CI에서 scripts/validate_ifc.py가 이 파일을 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel } from '../../src/ifc/fromModel';
import { circleLoop } from '../../src/geometry/sketch2d';
import { addEntities, createEmptyModel, newExtrusion, newLevel } from '../../src/model/factory';
import { loopToProfile } from '../../src/model/profile';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import { hasErrors, validateModel } from '../../src/model/validate';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');

describe('샘플 IFC', () => {
  it('두 레벨에 익스트루전 다섯 개(호 포함)를 만들어 IFC4로 쓴다', () => {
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
    ]);
    expect(hasErrors(validateModel(doc, registry))).toBe(false);

    const inputs = extrusionInputsFromModel(doc, registry);
    expect(inputs.map((i) => i.baseElevation).sort((a, b) => a - b)).toEqual([0, 0, 0, 3600, 3750]);
    const ifc = exportExtrusionsIfc(inputs, { projectName: '샘플 프로젝트', fileName: 'sample.ifc', timestamp: '2026-01-01T00:00:00' });
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'))");
    expect(ifc.match(/IFCBUILDINGELEMENTPROXY\(/g)).toHaveLength(5);
    expect(ifc.match(/IFCARCINDEX\(/g)).toHaveLength(3);
    expect(ifc.match(/IFCINDEXEDPOLYCURVE\(/g)).toHaveLength(2);
    for (const input of inputs) expect(ifc).toContain(`'${input.globalId}'`); // GlobalId가 IFC까지 유지
    expect(ifc).not.toMatch(/[^\x00-\x7f]/); // 한글은 모두 인코딩되어야 한다
    mkdirSync(outDir, { recursive: true });
    writeFileSync(resolve(outDir, 'sample.ifc'), ifc);
  });
});

function circleProfile() {
  const p = loopToProfile(circleLoop([-4000, 2000], 1000));
  return { profile: p.outer, arcs: p.arcs };
}
