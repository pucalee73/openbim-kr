// 끝과 윗면을 감은 벽 → IFC. 구멍 뚫린 단면(양 끝을 감은 고리)과 바닥 위에 선 벽, 창이 든 벽
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { packObm, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { hasErrors, validateModel } from '../../src/model/validate';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');

it('독립벽, 허리벽, 외벽 끝 → IFC. 저장했다 열어도 그대로', async () => {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel({ projectName: '벽 마감 샘플' }), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = () => store.query();
  const levelId = q().levels()[0]!.id;
  const type = (n: string) => q().all('type').find((t) => t.ifcClass === 'IfcWallType' && t.name.startsWith(n))!.id;
  run('floor.create', { levelId, typeId: q().all('type').find((t) => t.ifcClass === 'IfcSlabType')!.id, profiles: [{ profile: [[-1000, -1000], [9000, -1000], [9000, 5000], [-1000, 5000]] }] });
  const wall = (t: string, a: number[], b: number[], extra: object = {}) => run('wall.create', { levelId, typeId: type(t), lines: [{ a, b }], ...extra }).elementIds[0];
  const ids = [wall('내벽', [0, 0], [3000, 0], { capTop: true }), wall('칸막이', [0, 2000], [3000, 2000], { height: 1200, capTop: true }), wall('외벽', [4000, 0], [8000, 0])];
  for (const id of ids) run('params.set', { id, params: { noJoinStart: true, noJoinEnd: true } });
  expect(hasErrors(validateModel(store.doc, registry))).toBe(false);
  expect((await unpackObm(await packObm(store.doc, 'test'))).entities).toEqual(store.doc.entities);
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry), { projectName: '벽 마감 샘플', fileName: 'wall-cap.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc), joins: joinsFromModel(store.doc, registry) });
  expect(ifc).toContain('IFCWALL');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'wall-cap.ifc'), ifc);
});
