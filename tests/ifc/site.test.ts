// 대지의 위치와 진북 → IfcSite의 위도·경도, IfcGeometricRepresentationContext.TrueNorth. CI에서 스키마를 검증한다
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { addEntities, createEmptyModel, newWall } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'out');

it('위도·경도와 진북', () => {
  let doc = createEmptyModel({ projectName: '위치 샘플' });
  const q = new ModelQuery(doc);
  doc = addEntities(doc, newWall({ levelId: q.levels()[0]!.id, typeId: q.all('type').find((x) => x.layers)!.id, line: { a: [0, 0], b: [0, 6000] } }));
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, createDefaultRegistry()), {
    projectName: '위치 샘플', fileName: 'site.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc),
    site: { latitude: 37.5665, longitude: 126.978, trueNorth: -12.5 },
  });
  expect(ifc).toContain('(37,33,59,400000),(126,58,40,800000)');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'site.ifc'), ifc);
});
