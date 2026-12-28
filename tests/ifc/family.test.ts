// 문·창이 있는 벽 → IFC. tests/ifc/out/family.ifc는 CI에서 스키마와 체적을 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { nestCopy, nestValues } from '../../src/model/family';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';

it('문·창: 곧은 벽, 곡면 벽, 익스플로드한 벽, 뒤집은 문', () => {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel({ projectName: '문·창 샘플' }), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = store.query();
  const levelId = q.levels()[0]!.id;
  const types = q.all('type').filter((x) => x.ifcClass === 'IfcWallType').map((x) => x.id);
  const type = (family: string, i = 0) => q.familyTypes(q.families().find((f) => f.name === family)!.id)[i]!.id;
  const walls: string[] = run('wall.create', {
    levelId, typeId: types[0], height: 3000,
    lines: [{ a: [0, 0], b: [0, 6000] }, { a: [0, 6000], b: [9000, 6000] }, { a: [9000, 6000], b: [9000, 0], mid: [10500, 3000] }, { a: [9000, 0], b: [0, 0] }],
  }).elementIds;
  const [inner] = run('wall.create', { levelId, typeId: types[1], height: 3000, lines: [{ a: [4000, 0], b: [4000, 6000] }] }).elementIds;
  run('opening.place', { hostId: walls[0], typeId: type('고정창'), at: [0, 3000] });
  run('opening.place', { hostId: walls[1], typeId: type('두 칸 창'), at: [2000, 6000] });
  run('opening.place', { hostId: walls[1], typeId: type('두 칸 창'), at: [6500, 6000], handFlipped: true, sill: 300 });
  run('opening.place', { hostId: walls[2], typeId: type('고정창'), at: [10500, 3000] });
  run('opening.place', { hostId: walls[3], typeId: type('외여닫이문'), at: [6000, 0] });
  run('opening.place', { hostId: inner, typeId: type('외여닫이문'), at: [4000, 2000], faceFlipped: true, handFlipped: true });
  run('elements.explode', { ids: [walls[1]] });
  // 짧은 벽의 창: 개구부가 마감보다 크면 체적 검사(1%)에 걸린다
  const [short] = run('wall.create', { levelId, typeId: types[0], height: 2600, lines: [{ a: [2000, -6000], b: [0, -6000] }] }).elementIds;
  run('opening.place', { hostId: short, typeId: type('고정창'), at: [1000, -6000], sill: 600 });
  // 벽 요소 없이 놓은 창: 개구부 없이 창만
  run('opening.place', { free: { angle: 30, thickness: 250 }, levelId, typeId: type('고정창'), at: [-4000, 3000] });

  // 구멍만 있는 개구부, 그리고 부재로 나눈 창과 문 (구멍은 개구부로 남는다)
  const [bare] = run('wall.create', { levelId, typeId: types[0], height: 3000, lines: [{ a: [20000, 0], b: [12000, 0] }] }).elementIds;
  run('opening.place', { hostId: bare, typeId: type('개구부'), at: [18500, 0] });
  const win = run('opening.place', { hostId: bare, typeId: type('고정창'), at: [16000, 0] }).elementId;
  const door = run('opening.place', { hostId: bare, typeId: type('외여닫이문'), at: [13500, 0] }).elementId;
  run('elements.explode', { ids: [win, door] });

  // 문을 안에 든 창: 따로 세지 않는 것과 세는 것 (같은 개구부를 채우는 문), 그리고 한 겹 푼 것
  const [nest] = run('wall.create', { levelId, typeId: types[0], height: 3000, lines: [{ a: [36000, 0], b: [21000, 0] }] }).elementIds;
  const by = (name: string) => q.families().find((f) => f.name === name)!;
  const [win0, door0] = [by('고정창'), by('외여닫이문')];
  const nested = [true, false].map((shared) => {
    const { id: _i, kind: _k, ...rest } = win0;
    const item = { name: '문', family: { ...nestCopy(door0, {}), ...(shared ? { shared: true } : {}) }, typeName: '900 × 2100', at: ['W/2 - 450', 0, 0], values: { ...nestValues(door0), W: 900, H: 'H' } };
    return run('family.save', { family: { ...rest, name: `창과 문 ${shared}`, nested: [item] }, types: [{ name: '3000', values: { W: 3000, H: 2400 } }] }).typeIds[0];
  });
  nested.forEach((typeId, i) => run('opening.place', { hostId: nest, typeId, at: [33500 - i * 4500, 0], sill: 0 }));
  run('elements.explode', { ids: [run('opening.place', { hostId: nest, typeId: nested[0], at: [24000, 0], sill: 0, handFlipped: true }).elementId] });

  // 접어 둔 접이문과 가로 살 덧문
  const [fold] = run('wall.create', { levelId, typeId: types[0], height: 3000, lines: [{ a: [52000, 0], b: [37000, 0] }] }).elementIds;
  run('opening.place', { hostId: fold, typeId: type('접이문', 1), at: [47000, 0], values: { open: 75 } });
  run('opening.place', { hostId: fold, typeId: type('접이문', 0), at: [41000, 0], values: { open: 30 }, handFlipped: true });

  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry), {
    projectName: '문·창 샘플', fileName: 'family.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc), joins: joinsFromModel(store.doc, registry),
  });
  const n = (s: string) => ifc.split(`=${s}(`).length - 1;
  expect([n('IFCWINDOW'), n('IFCDOOR'), n('IFCOPENINGELEMENT'), n('IFCRELVOIDSELEMENT'), n('IFCRELFILLSELEMENT')]).toEqual([8, 6, 15, 15, 12]);
  expect(ifc).toContain("'NetSideArea'");
  expect(ifc.split("'Qto_OpeningElementBaseQuantities'").length - 1).toBe(4);
  // 유리 열여섯 장(고정창 넷, 두 칸 창 둘, 나눈 창 하나, 문을 안에 든 창 셋, 접이문의 문짝 넷)만 투명
  const glass = /(#\d+)=IFCSURFACESTYLESHADING\(#\d+,0\.7\);\s+(#\d+)=IFCSURFACESTYLE/.exec(ifc)![2];
  expect(ifc.split(`,(${glass}),$)`).length - 1).toBe(16);
  const out = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, 'family.ifc'), ifc);
});
