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

it.each([['floor', false], ['floor-slope', true], ['explode', false], ['explode-slope', true]] as const)('두 층 집: 외벽(곡면 하나), 내벽, 칸막이, 바닥(계단 자리 구멍) → %s', (file, shape) => {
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
  // 1층은 경사 화살표(고른 두께 → SweptSolid), 2층은 배수구처럼 내린 점 + 두께가 변하는 몰탈(→ Brep)
  const [f1, f2] = store.query().all('element').filter((x) => x.recipe.kind === 'floor').map((x) => x.id);
  if (shape) {
    run('floor.setSlope', { elementId: f1, slope: { a: [0, 0], b: [8000, 0], za: 0, zb: -80 } });
    run('floorType.edit', { typeId: house, layers: types.find((x) => x.id === house)!.layers!.map((l, i) => (i === 1 ? { ...l, variable: true } : l)) });
    run('floor.setPoints', { elementId: f2, points: [{ at: [2000, 1200], z: -30 }, { at: [7000, 4000], z: 20 }] });
  }
  // 천장: 아래층은 방 전체(1층은 경사 슬라브 밑), 위층은 일부만 덮어 막음판이 선다
  const ceiling = store.query().all('type').find((x) => x.ifcClass === 'IfcCoveringType')!.id;
  run('ceiling.createInRoom', { levelId: l1, typeId: ceiling, at: [2000, 2500] });
  run('ceiling.create', { levelId: l1, typeId: ceiling, height: 2200, profiles: [{ profile: [[1000, 1000], [3000, 1000], [3000, 3000], [1000, 3000]] }] });
  // 노출 측면: 뚫린 곳으로 마루를 30 내밀고, 천장은 석고보드를 20 내민다
  if (!shape) run('plate.setFace', { elementId: f2, ...base, holes: [{ profile: [[5030, 530], [5970, 530], [5970, 2970], [5030, 2970]] }] });
  run('plate.setFace', { elementId: store.query().all('element').filter((x) => x.recipe.kind === 'ceiling').at(-1)!.id, profile: [[980, 980], [3020, 980], [3020, 3020], [980, 3020]] });
  const explode = file.startsWith('explode');
  if (explode) run('elements.explode', { ids: store.query().all('element').filter((x) => x.id !== f1 && x.recipe.kind !== 'ceiling').map((x) => x.id) });
  const doc = store.doc;
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry), {
    projectName: '바닥 샘플', fileName: `${file}.ifc`, timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc), joins: joinsFromModel(doc, registry),
  });
  const slabs = explode ? 3 : 2; // 위 바닥이 마감과 슬라브로
  expect(ifc.match(/=IFCSLAB\(/g)).toHaveLength(slabs);
  expect(ifc.match(/=IFCWALL\(/g)).toHaveLength(explode ? 8 * 3 + 3 + 4 : 10);
  expect(ifc.match(/'Qto_SlabBaseQuantities'/g)).toHaveLength(slabs);
  expect(ifc.match(/\.AXIS3\.,\.NEGATIVE\./g)!.length).toBe(3); // 유형마다 하나 (바닥 둘, 천장 하나)
  if (!explode) expect(ifc.match(/=IFCRELCONNECTSELEMENTS\(/g)!.length).toBe(4 + 10 + 4); // 아래 바닥 ↔ 벽 4, 천장 ↔ 벽 4, 위 바닥 ↔ 아래층 4 + 위층 6
  expect(ifc.includes('IFCFACETEDBREP')).toBe(shape);
  const out = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, `${file}.ifc`), ifc);
});

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
it('벽 없는 옆면을 막은 바닥(평평한 것, 기운 것)과 옆면을 막은 개구부', () => {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel({ projectName: '옆면 막기' }), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = store.query();
  const levelId = q.levels()[0]!.id;
  const type = (n: string) => q.all('type').find((x) => x.name.startsWith(n))!.id;
  const box = (x: number) => [[x, 0], [x + 6000, 0], [x + 6000, 4000], [x, 4000]];
  const [, b] = run('floor.create', { levelId, typeId: type('주택 바닥'), profiles: [{ profile: box(0), holes: [{ profile: [[2000, 1500], [3000, 1500], [3000, 2500], [2000, 2500]] }] }, { profile: box(9000) }] }).elementIds;
  run('floor.setSlope', { elementId: b, slope: { a: [9000, 2000], b: [15000, 2000], za: 0, zb: -60 } });
  const [w] = run('wall.create', { typeId: type('외벽'), levelId, height: 2700, lines: [{ a: [0, 100], b: [6000, 100] }] }).elementIds;
  const f = q.families('opening')[0]!;
  run('opening.place', { hostId: w, typeId: q.familyTypes(f.id)[0]!.id, at: [1500, 100] });
  run('opening.place', { hostId: w, typeId: q.familyTypes(f.id)[0]!.id, at: [4500, 100], sill: 300 });
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry), { projectName: '옆면 막기', fileName: 'sides.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc) });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'sides.ifc'), ifc);
});
