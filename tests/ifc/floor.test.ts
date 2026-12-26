// 두 층 집의 벽과 바닥 → IFC. tests/ifc/out/floor.ifc는 CI에서 스키마와 체적을 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { createEmptyModel } from '../../src/model/factory';
import { wallOutlines } from '../../src/model/floorJoin';
import { createDefaultRegistry } from '../../src/model/parameters';
import { loopToProfile } from '../../src/model/profile';
import { ModelStore } from '../../src/model/store';

it('두 층 집: 외벽(곡면 하나), 내벽, 칸막이, 바닥(계단 자리 구멍)', () => {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel({ projectName: '바닥 샘플' }), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object) => {
    const r = ex.execute({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
  };
  run('level.create', { elevation: 3300 });
  const [l1, l2] = store.query().levels().map((l) => l.id);
  const types = store.query().all('type');
  const [ext, inner, partition] = types.filter((x) => x.ifcClass === 'IfcWallType').map((x) => x.id);
  const [house, bare] = types.filter((x) => x.ifcClass === 'IfcSlabType').map((x) => x.id);
  const ring = [{ a: [0, 0], b: [0, 5000] }, { a: [0, 5000], b: [8000, 5000] }, { a: [8000, 5000], b: [8000, 0], mid: [9500, 2500] }, { a: [8000, 0], b: [0, 0] }];
  run('wall.create', { levelId: l1, typeId: ext, lines: ring, topLevelId: l2 });
  run('wall.create', { levelId: l2, typeId: ext, lines: ring, height: 2700 });
  run('wall.create', { levelId: l2, typeId: inner, lines: [{ a: [4000, 0], b: [4000, 5000] }], height: 2400 });
  run('wall.create', { levelId: l2, typeId: partition, lines: [{ a: [0, 2500], b: [4000, 2500] }], height: 2400 });
  const o = loopToProfile(wallOutlines(store.query(), registry, l2!)[0]!);
  const base = { profile: o.outer, arcs: o.arcs };
  run('floor.create', { levelId: l1, typeId: bare, profiles: [base], baseOffset: 0 });
  run('floor.create', { levelId: l2, typeId: house, profiles: [{ ...base, holes: [{ profile: [[5000, 500], [6000, 500], [6000, 3000], [5000, 3000]] }] }] });
  const doc = store.doc;
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry), {
    projectName: '바닥 샘플', fileName: 'floor.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc), joins: joinsFromModel(doc, registry),
  });
  expect(ifc.match(/=IFCSLAB\(/g)).toHaveLength(2);
  expect(ifc.match(/=IFCSLABTYPE\(/g)).toHaveLength(2);
  expect(ifc.match(/'Qto_SlabBaseQuantities'/g)).toHaveLength(2);
  expect(ifc.match(/\.AXIS3\.,\.NEGATIVE\./g)).toHaveLength(2);
  expect(ifc.match(/=IFCRELCONNECTSELEMENTS\(/g)!.length).toBe(4 + 10); // 아래 바닥 ↔ 벽 4, 위 바닥 ↔ 아래층 4 + 위층 6
  const out = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, 'floor.ifc'), ifc);
});
