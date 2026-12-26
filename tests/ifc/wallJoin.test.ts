// 접합한 벽 → IFC. tests/ifc/out/wall-join.ifc는 CI에서 스키마와 체적을 검증한다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { exportExtrusionsIfc } from '../../src/ifc/exportExtrusions';
import { extrusionInputsFromModel, joinsFromModel, levelsFromModel } from '../../src/ifc/fromModel';
import { addEntities, createEmptyModel, newWall } from '../../src/model/factory';
import { elementForms } from '../../src/model/forms';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelQuery } from '../../src/model/query';
import type { WallLine } from '../../src/model/types';
import { hasErrors, validateModel } from '../../src/model/validate';
import { withWallJoins } from '../../src/model/wallJoin';

it('방 하나 + 내벽(낮음) + 칸막이 + 곡면 벽', () => {
  const registry = createDefaultRegistry();
  let doc = createEmptyModel({ projectName: '벽 접합 샘플' });
  const q = new ModelQuery(doc);
  const levelId = q.levels()[0]!.id;
  const [ext, inner, partition] = q.all('type').filter((x) => x.layers).map((x) => x.id);
  const wall = (typeId: typeof ext, line: WallLine, height = 3000) => newWall({ levelId, typeId: typeId!, line, height });
  doc = addEntities(doc, [
    ...wall(ext, { a: [0, 0], b: [0, 5000] }),
    ...wall(ext, { a: [0, 5000], b: [8000, 5000] }),
    ...wall(ext, { a: [8000, 5000], b: [8000, 0], mid: [9500, 2500] }),
    ...wall(ext, { a: [8000, 0], b: [0, 0] }),
    ...wall(inner, { a: [4000, 0], b: [4000, 5000] }, 2400),
    ...wall(partition, { a: [0, 2500], b: [4000, 2500] }),
  ]);
  doc = withWallJoins(doc, registry);
  expect(hasErrors(validateModel(doc, registry))).toBe(false);
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry), {
    projectName: '벽 접합 샘플', fileName: 'wall-join.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc), joins: joinsFromModel(doc, registry),
  });
  const rels = ifc.match(/IFCRELCONNECTSPATHELEMENTS\(.*\);/g)!;
  expect(rels).toHaveLength(8); // 모서리 넷, 내벽 둘, 칸막이 둘
  expect(rels.filter((r) => r.includes('.ATPATH.'))).toHaveLength(4);
  mkdirSync(resolve(dirname(fileURLToPath(import.meta.url)), 'out'), { recursive: true });
  writeFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'out', 'wall-join.ifc'), ifc);
});

it('접합하면 남는 것이 없는 짧은 벽도 내보낸다 (형상 없이 위치선만)', () => {
  const registry = createDefaultRegistry();
  let doc = createEmptyModel({ projectName: '짧은 벽' });
  const q = new ModelQuery(doc);
  const levelId = q.levels()[0]!.id;
  const inner = q.all('type').filter((x) => x.layers)[1]!.id;
  const stub = newWall({ levelId, typeId: inner, line: { a: [2000, 0], b: [2000, 95] }, height: 3000 });
  doc = withWallJoins(addEntities(doc, [...newWall({ levelId, typeId: inner, line: { a: [0, 0], b: [4000, 0] }, height: 3000 }), ...stub]), registry);
  expect(elementForms(new ModelQuery(doc).get(stub[0]!.id, 'element')!, registry, new ModelQuery(doc))).toEqual([]);
  const ifc = exportExtrusionsIfc(extrusionInputsFromModel(doc, registry), {
    projectName: '짧은 벽', fileName: 'wall-empty.ifc', timestamp: '2026-01-01T00:00:00', levels: levelsFromModel(doc), joins: joinsFromModel(doc, registry),
  });
  expect(ifc.match(/=IFCWALL\(/g)).toHaveLength(2);
  expect(ifc).not.toContain(',())'); // 빈 형상 목록은 스키마 위반
  writeFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'out', 'wall-empty.ifc'), ifc);
});
