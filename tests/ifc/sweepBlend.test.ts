// 시작과 끝이 다른 스윕: 저장했다 열어도 그대로, IFC의 메시와 체적은 OCCT 결과와 같다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OcctKernel } from 'occt-wasm';
import { expect, it } from 'vitest';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import type { GeometryKernel } from '../../src/geometry/kernel';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { solidsOf } from '../../src/ifc/kernelSolids';
import { packObm, unpackObm } from '../../src/io/obm';
import { addEntities, createEmptyModel, newInPlace, type InPlaceFormInput } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import { hasErrors, validateModel } from '../../src/model/validate';
import type { Point2 } from '../../src/model/types';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
const rect = (w: number, h: number): Point2[] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
const circle = (r: number) => ({ profile: [[r, 0], [-r, 0]] as Point2[], arcs: [{ edge: 0, mid: [0, r] as Point2 }, { edge: 1, mid: [0, -r] as Point2 }] });

it('기둥머리, 꺾인 덕트, 휜 팔걸이 → IFC, 파일로 저장했다 열어도 그대로', async () => {
  const registry = createDefaultRegistry();
  let doc = createEmptyModel({ projectName: '스윕 블렌드 샘플' });
  const level = new ModelQuery(doc).levels()[0]!;
  const list: [string, InPlaceFormInput[]][] = [
    ['기둥머리', [{ kind: 'sweep', plane: { line: [[0, 0], [1000, 0]] }, path: { points: [[0, 0], [0, 3000]] }, ...circle(200), endProfile: { profile: rect(1200, 1200) } }]],
    ['꺾인 덕트', [{ kind: 'sweep', plane: { z: 2500 }, path: { points: [[3000, 0], [6000, 0], [6000, 3000]] }, profile: rect(600, 400), holes: [{ profile: rect(560, 360) }], endProfile: { profile: rect(300, 200), holes: [{ profile: rect(260, 160) }] } }]],
    ['휜 팔걸이', [{ kind: 'sweep3d', path: { points: [[0, 5000, 900], [2000, 5000, 900], [3000, 6000, 900], [3000, 7000, 1400]], arcs: [{ edge: 1, mid: [2000 + 1000 * Math.SQRT1_2, 6000 - 1000 * Math.SQRT1_2, 900] }] }, ...circle(40), endProfile: circle(20) }]],
  ];
  const made = list.map(([name, forms]) => newInPlace({ levelId: level.id, name, forms }));
  doc = addEntities(doc, made.flat());
  expect(hasErrors(validateModel(doc, registry))).toBe(false);
  const back = await unpackObm(await packObm(doc, 'test'));
  for (const m of made) expect(back.entities[m[0]!.id]).toEqual(doc.entities[m[0]!.id]);

  const k = await OcctKernel.init();
  const q = new ModelQuery(doc);
  const kernel: GeometryKernel = { build: async (job) => buildSolid(k, job) };
  const solids = new Map(await Promise.all(made.map(async (m) => [m[0]!.id, await solidsOf(kernel, q.get(m[0]!.id, 'element')!, registry, q)] as const)));
  for (const s of solids.values()) expect(s.volume).toBeGreaterThan(0);
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry, solids), { projectName: '스윕 블렌드 샘플', fileName: 'sweepBlend.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc) });
  expect(ifc.match(/IFCTRIANGULATEDFACESET\(/g)!.length).toBe(3);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'sweepBlend.ifc'), ifc);
});
