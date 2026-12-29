// 보이드마다 자를 솔리드를 정하기(uncut): 체적, 구멍을 메우는 솔리드, 저장, IFC. out/uncut.ifc는 CI에서 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OcctKernel } from 'occt-wasm';
import { beforeAll, expect, it } from 'vitest';
import type { GeometryKernel } from '../../src/geometry/kernel';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { solidsOf } from '../../src/ifc/kernelSolids';
import { packObm, unpackObm } from '../../src/io/obm';
import { addEntities, createEmptyModel, newInPlace } from '../../src/model/factory';
import { cleanUncut, elementParts } from '../../src/model/forms';
import { newGlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import type { Point2 } from '../../src/model/types';
import { validateModel } from '../../src/model/validate';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const registry = createDefaultRegistry();
let kernel: GeometryKernel;
beforeAll(async () => {
  const k = await OcctKernel.init();
  kernel = { build: async (job) => buildSolid(k, job) };
});

it('떨어진 두 상자와 둘을 지나는 보이드: 하나만 자른다', async () => {
  const [a, b] = [newGlobalId(), newGlobalId()];
  const make = (uncut?: string[]) => {
    const doc = createEmptyModel({ projectName: '절단' });
    const levelId = new ModelQuery(doc).levels()[0]!.id;
    const forms = [{ id: a, profile: rect(0, 0, 1000, 1000), end: 1000 }, { id: b, profile: rect(2000, 0, 3000, 1000), end: 1000 }, { void: true, ...(uncut ? { uncut: uncut as never } : {}), profile: rect(-100, 250, 3100, 750), start: 0, end: 500 }];
    const e = newInPlace({ levelId, name: '두 상자', forms });
    return { doc: addEntities(doc, e), id: e[0]!.id };
  };
  const volume = async (m: ReturnType<typeof make>) => {
    const q = new ModelQuery(m.doc);
    return (await solidsOf(kernel, q.get(m.id, 'element')!, registry, q)).volume / 1e9;
  };
  expect(await volume(make())).toBeCloseTo(1.5, 6);
  expect(await volume(make([b]))).toBeCloseTo(1.75, 6);
  expect(await volume(make([a, b]))).toBeCloseTo(2, 6);
  const bad = make([newGlobalId()]);
  expect(validateModel(bad.doc, registry).some((e) => e.code === 'inPlace.uncut')).toBe(true);
  expect(cleanUncut([{ id: a }, { id: b, void: true, uncut: [a, newGlobalId()] }])).toEqual([{ id: a }, { id: b, void: true, uncut: [a] }]);
});

it('벽의 구멍을 다른 재료의 솔리드로 메운다: 메운 솔리드는 온전하고 겹친 물량은 없다', async () => {
  const [wall, infill] = [newGlobalId(), newGlobalId()];
  let doc = createEmptyModel({ projectName: '절단 관계' });
  const q0 = new ModelQuery(doc);
  const e = newInPlace({
    levelId: q0.levels()[0]!.id,
    name: '구멍을 메운 벽',
    part: 'structure',
    forms: [
      { id: wall, profile: rect(0, 0, 4000, 200), end: 3000 },
      { id: infill, part: 'interior', profile: rect(1000, 0, 2000, 200), start: 1000, end: 2000 },
      { void: true, uncut: [infill], profile: rect(1000, -100, 2000, 300), start: 1000, end: 2000 },
    ],
  });
  doc = addEntities(doc, e);
  doc = await unpackObm(await packObm(doc, 'test'));
  expect(validateModel(doc, registry)).toEqual([]);
  const q = new ModelQuery(doc);
  const el = q.get(e[0]!.id, 'element')!;
  const jobs = elementParts(el, registry, q);
  expect(jobs[1]!.forms.some((f) => f.carve?.length)).toBe(true);
  const s = await solidsOf(kernel, el, registry, q);
  expect(s.parts!.map((p) => p.volume / 1e9)).toEqual([expect.closeTo(2.2, 6), expect.closeTo(0.2, 6)]);
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry, new Map([[el.id, s]])), { projectName: '절단 관계', fileName: 'uncut.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc) });
  expect(ifc).toContain('IFCBOOLEANRESULT(.DIFFERENCE.');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'uncut.ifc'), ifc);
}, 60_000);
