// 바닥 위에 놓는 패밀리 → IFC. tests/ifc/out/component.ifc는 CI에서 스키마를 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OcctKernel } from 'occt-wasm';
import { expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { solidsOf } from '../../src/ifc/kernelSolids';
import { createEmptyModel } from '../../src/model/factory';
import { nestCopy, seedFamily } from '../../src/model/family';
import { newGlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import { FLOOR_CATEGORIES } from '../../src/model/types';

it('책장, 기운 난간, 난간을 품은 것, 분류마다 하나', async () => {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel({ projectName: '구성요소 샘플' }), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object): any => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  const q = store.query();
  const levelId = q.levels()[0]!.id;
  const by = (n: string) => q.families().find((f) => f.name === n)!;
  const type = (n: string) => q.familyTypes(by(n).id)[0]!.id;
  run('component.place', { typeId: type('책장'), levelId, at: [0, 0] });
  run('component.place', { typeId: type('난간'), levelId, at: [3000, 0], angle: 30, values: { up: 1500, ext: 300 } });
  // 기본 계단: 참, 돌음단, 사이의 단
  for (const [n, x, values] of [['곧은 계단', 0, {}], ['ㄱ자 계단', 4000, {}], ['ㄱ자 계단', 8000, { turn: 3, railR: true }], ['ㄷ자 계단', 12000, { turn: 2, gap: 600, mid: 2 }]] as const) run('component.place', { typeId: type(n), levelId, at: [x, 9000], values });
  FLOOR_CATEGORIES.forEach((c, i) => {
    const [f, ty] = seedFamily(c, `시험 ${c}`, q.materials()[0]!.id, newGlobalId);
    const { id: _i, kind: _k, ...family } = f;
    const nested = c === 'stair' ? [{ name: '난간', family: { ...nestCopy(by('난간'), {}), shared: true }, typeName: '기본 1200', at: [0, 300, 0], repeat: { count: 2, step: [0, 600, 0] } }] : undefined;
    const { typeIds } = run('family.save', { family: { ...family, ...(nested ? { nested } : {}) }, types: [{ name: ty.name, values: ty.values }] });
    run('component.place', { typeId: typeIds[0], levelId, at: [i * 3000, 5000], handFlipped: true });
  });
  const k = await OcctKernel.init();
  const kernel = { build: async (job: any) => buildSolid(k, job) };
  const solids = new Map(await Promise.all(store.query().all('element').map(async (el) => [el.id, await solidsOf(kernel, el, registry, store.query())] as const)));
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(store.doc, registry, solids), { projectName: '구성요소 샘플', fileName: 'component.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(store.doc) });
  const n = (s: string) => ifc.split(`=${s}(`).length - 1;
  expect([n('IFCFURNITURE'), n('IFCSANITARYTERMINAL'), n('IFCSTAIR'), n('IFCRAILING'), n('IFCBUILDINGELEMENTPROXY')]).toEqual([2, 1, 5, 18, 1]);
  expect(ifc.split("'Qto_RailingBaseQuantities'").length - 1).toBe(18);
  const out = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, 'component.ifc'), ifc);
});
