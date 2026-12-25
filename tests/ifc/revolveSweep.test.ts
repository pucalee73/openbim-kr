// 회전(IfcRevolvedAreaSolid)·스윕(IfcTriangulatedFaceSet)을 IFC로. tests/ifc/out/revolve-sweep.ifc는 CI에서 검증한다.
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

it('회전 → IfcRevolvedAreaSolid, 스윕 → 닫힌 면 집합, 섞으면 전체를 면 집합 하나로', async () => {
  const registry = createDefaultRegistry();
  let doc = createEmptyModel({ projectName: '회전·스윕 샘플' });
  const levelId = new ModelQuery(doc).levels()[0]!.id;
  const add = (name: string, forms: InPlaceFormInput[]) => {
    const e = newInPlace({ levelId, name, baseOffset: 100, forms });
    doc = addEntities(doc, e);
    return e[0]!.id;
  };
  // 비스듬한 수직면에서 270° 회전 (시작 30°)
  add('링 270도', [{ kind: 'revolve', plane: { line: [[0, 0], [3000, 4000]] }, axis: [[0, 0], [0, 1000]], profile: rect(1000, 0, 1500, 2000), startAngle: 30, endAngle: 300 }]);
  // 수평면에서 X축과 나란한 축 둘레로 (누운 원기둥)
  add('누운 원기둥', [{ kind: 'revolve', plane: { z: 800 }, axis: [[6000, 0], [9000, 0]], profile: rect(6000, 0, 9000, 500) }]);
  // ㄱ자 경로 몰딩
  add('몰딩', [{ kind: 'sweep', plane: { z: 2400 }, path: { points: [[10000, 0], [14000, 0], [14000, 3000]] }, profile: rect(-50, 0, 50, 200) }]);
  // 판에서 닫힌 스윕 홈을 파냄
  add('홈 판', [
    { profile: rect(0, 6000, 4000, 9000), end: 300 },
    { kind: 'sweep', void: true, plane: { z: 300 }, path: { points: rect(500, 6500, 3500, 8500), closed: true }, profile: rect(-50, -100, 50, 100) },
  ]);
  // 난간: 경사 → 참 → 경사진 채로 꺾임
  add('난간', [{ kind: 'sweep3d', path: { points: [[0, 12000, 900], [3000, 12000, 2700], [4000, 12000, 2700], [4000, 15000, 4500], [6000, 15000, 5700]] }, profile: rect(-30, -20, 30, 20) }]);
  // 계단참처럼 스윕과 면이 겹쳐 닿는 솔리드 합치기 (12-23 계단 모델에서 계단참이 사라지던 경우)
  const slab = (x: number): Point2[] => [[x, 0], [x + 1000, 600], [x + 1300, 600], [x + 1300, 400], [x, -200]];
  add('경사판과 참', [
    { kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 18000], [0, 19200]] }, profile: slab(0) },
    { profile: rect(1000, 18000, 2200, 20500), start: 400, end: 600 },
    { kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 19300], [0, 20500]] }, profile: slab(0) },
  ]);
  expect(validateModel(doc, registry)).toEqual([]);

  const k = await OcctKernel.init();
  const kernel = { build: (job: Parameters<typeof buildSolid>[1]) => Promise.resolve(buildSolid(k, job)) };
  const solids = new Map<GlobalId, ElementSolids>();
  for (const el of new ModelQuery(doc).all('element')) solids.set(el.id, await elementSolids(kernel, elementForms(el, registry, new ModelQuery(doc))));
  expect(() => extrusionInputsFromModel(doc, registry)).not.toThrow();
  const opts = { projectName: '회전·스윕 샘플', fileName: 'revolve-sweep.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc) };
  expect(() => exportExtrusionsIfc(extrusionInputsFromModel(doc, registry), opts)).toThrow('메시가 없음');
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry, solids), opts);
  expect(ifc.match(/=IFCREVOLVEDAREASOLID/g)).toHaveLength(2);
  expect(ifc.match(/=IFCTRIANGULATEDFACESET/g)).toHaveLength(4);
  expect(ifc).not.toContain('IFCBOOLEANRESULT'); // 스윕이 섞이면 전체를 면 집합 하나로
  expect(ifc).toContain("'Body','Tessellation'");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'revolve-sweep.ifc'), ifc);
}, 60_000);
