// 실 → IfcSpace: 레벨에 모으고, 마감면까지의 형상과 물량. CI에서 스키마와 체적을 검증한다
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel, spacesFromModel } from '../../src/ifc/fromModel';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');

it('실과 떨어져 선 벽, 둘러싸이지 않은 실', () => {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel({ projectName: '실 샘플' }), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => { const r = ex.execute<any>({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
  const levelId = store.query().levels()[0]!.id;
  const wall = (n: string, pts: number[][]) => run('wall.create', { levelId, typeId: store.query().all('type').find((x) => x.ifcClass === 'IfcWallType' && x.name.startsWith(n))!.id, height: 2800, lines: pts.slice(1).map((b, i) => ({ a: pts[i], b })) }).elementIds;
  wall('외벽', [[-150, -150], [-150, 4150], [6150, 4150], [6150, -150], [-150, -150]]);
  wall('내벽', [[4500, 1500], [4500, 2500]]);
  run('roomLine.create', { levelId, lines: [{ a: [3000, 0], b: [3000, 4000] }] });
  run('room.create', { levelId, at: [1500, 2000], name: '침실', number: '101', habitable: true });
  run('room.create', { levelId, at: [3500, 500], name: '거실' });
  const extra = wall('내벽', [[20000, 0], [20000, 3000], [23000, 3000], [23000, 0], [20000, 0]]);
  run('room.create', { levelId, at: [21500, 1500], name: '창고' });
  run('elements.delete', { ids: [extra[0]] });
  const { doc } = store;
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry), { projectName: '실 샘플', fileName: 'room.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc), joins: joinsFromModel(doc, registry), spaces: spacesFromModel(doc, registry) });
  expect(ifc.match(/=IFCSPACE\(/g)).toHaveLength(3);
  expect(ifc).toContain("IFCQUANTITYAREA('NetFloorArea',$,$,12.,$)");
  expect(ifc).toContain("IFCQUANTITYLENGTH('Height',$,$,2800.,$)");
  expect(ifc).toContain('IFCAREAMEASURE(13.545');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'room.ifc'), ifc);
});
