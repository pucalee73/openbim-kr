// 가져온 모델을 다시 IFC로: 면 덩어리(닫힌 것, 열린 것)와 되살린 벽. tests/ifc/out/imported.ifc는 CI에서 스키마와 체적을 검증한다.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { solidsOf } from '../../src/ifc/kernelSolids';
import { readIfc } from '../../src/ifc/readIfc';
import { buildIfcModel } from '../../src/io/importIfc';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';

const here = dirname(fileURLToPath(import.meta.url));
const registry = createDefaultRegistry();

it('가져온 것을 다시 내보낸다', async () => {
  const raw = await readIfc(new Uint8Array(readFileSync(resolve(here, '../fixtures/links3d/sample.ifc'))), `${process.cwd()}/node_modules/web-ifc/web-ifc-node.wasm`);
  const mesh = (name: string, pos: number[], idx: number[]) => ({ guid: '', cls: 'IFCFURNITURE', name, typeName: '', level: 0, layers: null, pieces: [{ pos: Float64Array.from(pos), idx: Uint32Array.from(idx), material: { name: '', color: '#336699' } }] });
  const products = [...raw.products, mesh('뿔', [9000, 0, 0, 10000, 0, 0, 9000, 1000, 0, 9000, 0, 1000], [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]), mesh('잎', [12000, 0, 0, 13000, 0, 0, 12000, 0, 1000], [0, 1, 2])];
  const { doc, meshes } = buildIfcModel({ ...raw, products }, registry);
  expect(meshes).toBe(2);
  const q = new ModelQuery(doc);
  const kernel = { build: async (job: any) => buildSolid(null as never, job) };
  const only = new Map(await Promise.all(q.all('element').filter((e) => e.recipe.kind === 'inPlace' && e.recipe.forms.every((f) => f.kind === 'mesh')).map(async (e) => [e.id, await solidsOf(kernel, e, registry, q)] as const)));
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry, only), { projectName: '가져온 것', fileName: 'imported.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc), joins: joinsFromModel(doc, registry) });
  expect(ifc.match(/IFCTRIANGULATEDFACESET\([^)]*,\$,\.T\./g)).toHaveLength(1);
  expect(ifc.match(/IFCTRIANGULATEDFACESET\([^)]*,\$,\.F\.,\(\(1,2,3\)\)/g)).toHaveLength(1);
  mkdirSync(resolve(here, 'out'), { recursive: true });
  writeFileSync(resolve(here, 'out/imported.ifc'), ifc);
});
