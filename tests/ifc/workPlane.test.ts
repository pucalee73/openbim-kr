// 경사면·수직면 위의 익스트루전을 IFC로. tests/ifc/out/work-plane.ifc는 CI에서 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OcctKernel } from 'occt-wasm';
import { expect, it } from 'vitest';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { elementSolids, type ElementSolids } from '../../src/ifc/kernelSolids';
import { addEntities, createEmptyModel, newInPlace, type InPlaceFormInput } from '../../src/model/factory';
import { elementForms } from '../../src/model/forms';
import type { GlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import type { Point2 } from '../../src/model/types';
import { validateModel } from '../../src/model/validate';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

it('경사면·수직면 익스트루전 → 자리를 돌린 IfcExtrudedAreaSolid, 보이드는 CSG', async () => {
  const registry = createDefaultRegistry();
  let doc = createEmptyModel({ projectName: '작업면 샘플' });
  const levelId = new ModelQuery(doc).levels()[0]!.id;
  const add = (name: string, forms: InPlaceFormInput[]) => {
    const e = newInPlace({ levelId, name, baseOffset: 100, forms });
    doc = addEntities(doc, e);
    return e[0]!.id;
  };
  const slope = (x: number) => ({ origin: [x + 4000, 0, 3000], normal: [0.6, 0, 0.8], xDir: [0, 1, 0] }) as const;
  // 경사면에 세운 상자 하나
  add('경사면 상자', [{ kind: 'extrude', plane: slope(0), profile: rect(1000, 500, 2000, 1500), start: 0, end: 700 }]);
  // 박공 덩어리 + 경사면에 수직인 굴뚝 + 천창 구멍
  const gable = add('박공지붕', [
    { kind: 'extrude', plane: { line: [[10000, 0], [14000, 0]] }, profile: [[0, 3000], [4000, 3000], [2000, 4500]], start: 0, end: -6000 },
    { kind: 'extrude', plane: slope(10000), profile: rect(1000, 500, 2000, 1500), start: -100, end: 700 },
    { kind: 'extrude', void: true, plane: slope(10000), profile: rect(3500, 500, 4500, 1500), start: 100, end: -300 },
  ]);
  expect(validateModel(doc, registry)).toEqual([]);

  const k = await OcctKernel.init();
  const kernel = { build: (job: Parameters<typeof buildSolid>[1]) => Promise.resolve(buildSolid(k, job)) };
  const solids = new Map<GlobalId, ElementSolids>();
  for (const el of new ModelQuery(doc).all('element')) solids.set(el.id, await elementSolids(kernel, elementForms(el, registry, new ModelQuery(doc))));
  const r = buildSolid(k, { forms: elementForms(new ModelQuery(doc).get(gable, 'element')!, registry, new ModelQuery(doc)) });
  expect(r.volume! / 1e9).toBeCloseTo(18 + 0.7 - 0.3, 6);
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry, solids), { projectName: '작업면 샘플', fileName: 'work-plane.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc) });
  expect(ifc.match(/=IFCEXTRUDEDAREASOLID/g)!.length).toBeGreaterThanOrEqual(4);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'work-plane.ifc'), ifc);
}, 60_000);
