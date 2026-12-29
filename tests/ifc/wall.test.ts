// 벽 → IfcWall + IfcWallType + 재료 레이어. tests/ifc/out/wall.ifc는 CI에서 스키마와 체적을 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { addEntities, createEmptyModel, newLevel, newWall } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { ModelStore } from '../../src/model/store';
import { hasErrors, validateModel } from '../../src/model/validate';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');

it('외벽·내벽·칸막이·곡면 벽', () => {
  const registry = createDefaultRegistry();
  let doc = createEmptyModel({ projectName: '벽 샘플' });
  const q = new ModelQuery(doc);
  const levelId = q.levels()[0]!.id;
  const [ext, inner, partition] = q.all('type').filter((x) => x.layers).map((x) => x.id);
  const top = newLevel({ buildingId: q.all('building')[0]!.id, name: '2층', elevation: 3600 });
  const topLevelId = top[0]!.id;
  doc = addEntities(doc, [
    ...top,
    ...newWall({ levelId, typeId: ext!, line: { a: [0, 0], b: [0, 6000] }, topLevelId }),
    ...newWall({ levelId, typeId: ext!, line: { a: [1000, 0], b: [5000, 3000] }, flipped: true, locationLine: 'finishExterior', baseOffset: -200 }),
    ...newWall({ levelId, typeId: ext!, line: { a: [8000, 0], b: [12000, 0], mid: [10000, 2000] } }),
    ...newWall({ levelId, typeId: inner!, line: { a: [0, -3000], b: [4000, -3000] } }),
    ...newWall({ levelId, typeId: partition!, line: { a: [0, -5000], b: [3000, -6000] }, topLevelId, topOffset: -100 }),
  ]);
  expect(hasErrors(validateModel(doc, registry))).toBe(false);
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry), { projectName: '벽 샘플', fileName: 'wall.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc) });
  const count = (re: RegExp) => ifc.match(re)?.length ?? 0;
  expect(count(/IFCWALL\(/g)).toBe(5);
  expect(count(/IFCWALLTYPE\(/g)).toBe(3);
  expect(count(/IFCBUILDINGELEMENTPART\(/g)).toBe(3 * 4 + 2); // 외벽 셋 × (콘크리트·석고보드·벽돌·단열재), 내벽 둘. 칸막이는 석고보드뿐이라 벽에 바로
  expect(count(/IFCMATERIAL\(/g)).toBe(7); // 쓰는 재료만 (일반석재는 안 씀)
  expect(count(/IFCMATERIALLAYERSETUSAGE\(/g)).toBe(4);
  expect(count(/IFCBOOLEANRESULT\(/g)).toBe(0);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'wall.ifc'), ifc);
});

it('프로파일을 고친 벽: 박공, 아치, 구멍', () => {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel({ projectName: '벽 프로파일' }), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = store.query();
  const typeId = q.all('type').find((x) => x.ifcClass === 'IfcWallType' && x.name.includes('외벽'))!.id;
  const c = [[0, 0], [0, 6000], [8000, 6000], [8000, 0]];
  const ids = run('wall.create', { typeId, levelId: q.levels()[0]!.id, height: 3000, lines: c.map((a, i) => ({ a, b: c[(i + 1) % 4] })) }).elementIds;
  run('wall.setProfile', { elementId: ids[0], profile: [[0, 0], [6000, 0], [6000, 3000], [3000, 5000], [0, 3000]] });
  run('wall.setProfile', { elementId: ids[3], profile: [[0, 0], [5000, 0], [5000, 1500], [7000, 1500], [7000, 0], [8000, 0], [8000, 3000], [0, 3000]], arcs: [{ edge: 2, mid: [6000, 2500] }], holes: [{ profile: [[2500, 900], [3500, 900], [3500, 1900], [2500, 1900]] }] });
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry), { projectName: '벽 프로파일', fileName: 'wallProfile.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc) });
  expect(ifc.match(/IFCWALL\(/g)).toHaveLength(4);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'wallProfile.ifc'), ifc);
});
