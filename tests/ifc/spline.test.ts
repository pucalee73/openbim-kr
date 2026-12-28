// 스플라인 단면(인플레이스): 접하는 호의 연속(IfcIndexedPolyCurve)으로 나가고, 체적은 OCCT 결과와 같다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OcctKernel } from 'occt-wasm';
import { expect, it } from 'vitest';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { packObm, unpackObm } from '../../src/io/obm';
import { addEntities, createEmptyModel, newInPlace, type InPlaceFormInput } from '../../src/model/factory';
import { elementForms } from '../../src/model/forms';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import { hasErrors, validateModel } from '../../src/model/validate';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');

it('안내데스크와 구멍 뚫린 캐노피 → IFC, 파일로 저장했다 열어도 그대로', async () => {
  const registry = createDefaultRegistry();
  let doc = createEmptyModel({ projectName: '스플라인 샘플' });
  const level = new ModelQuery(doc).levels()[0]!;
  const desk: InPlaceFormInput = { profile: [[0, 0], [4000, 0], [4000, 700], [0, 700]], splines: [{ edge: 0, points: [[1300, -500], [2800, 250]] }], end: 1050 };
  const canopy: InPlaceFormInput[] = [
    { profile: [[0, 3000]], splines: [{ edge: 0, points: [[3000, 2500], [5000, 4500], [2500, 6500], [-500, 5200]], closed: true }], holes: [{ profile: [[1500, 4000]], splines: [{ edge: 0, points: [[2800, 4000], [2600, 5000], [1600, 5100]], closed: true }] }], start: 2700, end: 2900 },
    { profile: [[-300, 3500], [300, 3500], [300, 4100], [-300, 4100]], start: 0, end: 2750 },
  ];
  const a = newInPlace({ levelId: level.id, name: '안내데스크', forms: [desk] });
  const b = newInPlace({ levelId: level.id, name: '캐노피', forms: canopy });
  doc = addEntities(doc, [...a, ...b]);
  expect(hasErrors(validateModel(doc, registry))).toBe(false);
  expect((await unpackObm(await packObm(doc, 'test'))).entities[b[0]!.id]).toEqual(doc.entities[b[0]!.id]);

  const k = await OcctKernel.init();
  const q = new ModelQuery(doc);
  const volumes = new Map([a, b].map((x) => [x[0]!.id, { volume: buildSolid(k, { forms: elementForms(q.get(x[0]!.id, 'element')!, registry, q) }).volume }]));
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry, volumes), { projectName: '스플라인 샘플', fileName: 'spline.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc) });
  expect(ifc).toContain('IFCINDEXEDPOLYCURVE');
  expect(ifc).not.toContain('IFCBSPLINE');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'spline.ifc'), ifc);
});
