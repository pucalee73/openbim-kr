// 링크한 .obm을 IFC에 넣기: 돌려 놓은 건물 둘(같은 파일). tests/ifc/out/linkedModel.ifc는 CI에서 스키마와 체적을 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { packObm } from '../../src/io/obm';
import { modelsForIfc } from '../../src/io/otherModel';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
const registry = createDefaultRegistry();
const open = (projectName: string) => {
  const store = new ModelStore(createEmptyModel({ projectName }), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const type = (cls: string) => store.query().all('type').find((x) => x.ifcClass === cls)!.id;
  return { store, run, type, level: store.query().levels()[0]!.id };
};

it('같은 파일을 두 자리에 링크하면 저마다 다른 id로, 다시 내보내도 같은 id로 나간다', async () => {
  const b = open('B동');
  b.run('level.create', { elevation: 3000, name: '2층' });
  const up = b.store.query().levels()[1]!.id;
  const P = [[0, 0], [5000, 0], [5000, 4000], [0, 4000]];
  const { elementIds } = b.run('wall.create', { levelId: b.level, typeId: b.type('IfcWallType'), lines: P.map((a, i) => ({ a, b: P[(i + 1) % 4] })), topLevelId: up });
  b.run('floor.create', { levelId: b.level, typeId: b.type('IfcSlabType'), profiles: [{ profile: P }] });
  b.run('opening.place', { hostId: elementIds[0], typeId: b.type('IfcWindowType'), at: [2500, 0], sill: 900 });
  b.run('extrusion.create', { levelId: up, profile: [[1000, 1000], [2000, 1000], [2000, 2000], [1000, 2000]], height: 800 });
  const bytes = await packObm(b.store.doc, 'test');
  const a = open('A동');
  a.run('extrusion.create', { levelId: a.level, profile: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]], height: 3000 });
  for (const over of [{ origin: [10000, 0, 0], angle: 30 }, { origin: [0, 12000, 450] }]) a.run('underlay.create', { format: 'obm', fileName: 'B동.obm', fileId: 'b'.repeat(64), levelId: a.level, ...over });
  const make = async () => {
    const { docs, levels } = await modelsForIfc(a.store.doc, a.store.query().underlays().map((u) => ({ u, bytes })));
    const all = [a.store.doc, ...docs];
    return exportExtrusionsIfc(all.flatMap((d) => extrusionInputsFromModel(d, registry)), { projectName: 'A동', fileName: 'linkedModel.ifc', timestamp: '2026-01-01T00:00:00', levels: [...levelsFromModel(a.store.doc), ...levels], joins: all.flatMap((d) => joinsFromModel(d, registry)) });
  };
  const ifc = await make();
  const count = (re: RegExp) => ifc.match(re)?.length ?? 0;
  expect(count(/IFCWALL\(/g)).toBe(8);
  expect(count(/IFCSLAB\(/g)).toBe(2);
  expect(count(/IFCWINDOW\(/g)).toBe(2);
  expect(count(/IFCBUILDINGELEMENTPROXY\(/g)).toBe(3);
  expect(count(/IFCBUILDINGSTOREY\(/g)).toBe(4); // 우리 0, B동 3000 / 둘째 것은 450과 3450
  const walls = (s: string) => [...s.matchAll(/IFCWALL\('([^']+)'/g)].map((m) => m[1]);
  expect(new Set(walls(ifc)).size).toBe(8);
  expect(walls(await make())).toEqual(walls(ifc));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'linkedModel.ifc'), ifc);
});
