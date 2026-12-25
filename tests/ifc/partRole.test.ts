// 구성이 섞인 모델 인플레이스를 IFC로: 요소 + 구성마다 IfcBuildingElementPart. tests/ifc/out/part-role.ifc는 CI에서 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OcctKernel } from 'occt-wasm';
import { expect, it } from 'vitest';
import type { GeometryKernel } from '../../src/geometry/kernel';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { solidsOf } from '../../src/ifc/kernelSolids';
import { addEntities, createEmptyModel, newExtrusion, newInPlace } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import type { Point2 } from '../../src/model/types';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

it('구조·외부마감(스윕 두겁 포함)·내부마감 → 부분 셋, 단일 구성은 요소에 속성', async () => {
  const registry = createDefaultRegistry();
  let doc = createEmptyModel({ projectName: '구성 샘플' });
  const levelId = new ModelQuery(doc).levels()[0]!.id;
  const wall = newInPlace({
    levelId,
    name: '파라펫',
    baseOffset: 500,
    part: 'structure',
    forms: [
      { profile: rect(0, 0, 4000, 200), end: 1200 },
      { profile: rect(0, -100, 4000, 0), end: 1200, part: 'exterior' },
      { kind: 'sweep', part: 'exterior', plane: { z: 1200 }, path: { points: [[0, 100], [4000, 100]] }, profile: rect(-150, 0, 250, 50) },
      { profile: rect(0, 200, 4000, 230), end: 1000, part: 'interior' },
      { void: true, profile: rect(1000, -500, 1300, 500), start: 200, end: 400 },
    ],
  });
  doc = addEntities(doc, [
    ...wall,
    ...newExtrusion({ levelId, profile: rect(6000, 0, 6600, 600), height: 3000, name: '기둥', part: 'structure' }),
    ...newExtrusion({ levelId, profile: rect(8000, 0, 8600, 600), height: 3000, name: '상자' }),
  ]);
  const k = await OcctKernel.init();
  const kernel: GeometryKernel = { build: async (job) => buildSolid(k, job) };
  const el = new ModelQuery(doc).get(wall[0]!.id, 'element')!;
  const solids = new Map([[el.id, await solidsOf(kernel, el, registry, new ModelQuery(doc))]]);
  const write = () => exportExtrusionsIfc(extrusionInputsFromModel(doc, registry, solids), { projectName: '구성 샘플', fileName: 'part-role.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc) });
  const ifc = write();
  const parts = ifc.match(/IFCBUILDINGELEMENTPART\('[^']+'/g)!;
  expect(parts).toHaveLength(3);
  expect(write().match(/IFCBUILDINGELEMENTPART\('[^']+'/g)).toEqual(parts); // 다시 내보내도 같은 GlobalId
  expect(ifc.match(/IFCBUILDINGELEMENTPROXY\(/g)).toHaveLength(3);
  // 속성 묶음은 구성마다 하나, 구조는 벽의 부분과 기둥이 함께
  expect(ifc.match(/IFCLABEL\('(STRUCTURE|INTERIOR|EXTERIOR|NONE)'\)/g)!.sort()).toEqual(["IFCLABEL('EXTERIOR')", "IFCLABEL('INTERIOR')", "IFCLABEL('STRUCTURE')"]);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'part-role.ifc'), ifc);
}, 60_000);
