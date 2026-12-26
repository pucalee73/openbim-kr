import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { migrateModel, ObmError, packObm, unpackObm } from '../../src/io/obm';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';

const sq = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];

/** 모든 종류의 객체·레시피가 든 모델 */
function fullModel() {
  const store = new ModelStore(createEmptyModel({ projectName: '한글 이름 ㎡' }), createDefaultRegistry());
  const ex = new CommandExecutor(store, createDefaultCommands());
  const q = store.query();
  const levelId = q.levels()[0]!.id;
  const run = (command: string, args: unknown) => {
    const r = ex.execute({ command, args });
    expect(r.ok, command).toBe(true);
  };
  run('level.create', { elevation: 3600 });
  run('extrusion.create', { levelId, profile: [[2000, 0], [0, 0]], arcs: [{ edge: 0, mid: [1000, 1000] }, { edge: 1, mid: [1000, -1000] }], height: 1234.56, baseOffset: -100, holes: [{ profile: [[900, -100], [1100, -100], [1000, 100]] }] });
  run('inPlace.create', {
    levelId,
    forms: [
      { profile: sq, start: 0, end: -500, part: 'structure', material: q.materials()[0]!.id },
      { kind: 'revolve', plane: { line: [[0, 0], [300, 400]] }, axis: [[0, 0], [0, 1]], profile: [[100, 0], [200, 0], [200, 50]], startAngle: 10, endAngle: 200 },
      { kind: 'sweep', void: true, plane: { z: 12 }, path: { points: sq, closed: true }, profile: [[0, 0], [50, 0], [0, 50]] },
    ],
  });
  run('view.edit', { viewId: q.views()[0]!.id, sectionBox: { min: [0, 0, 0], max: [1, 2, 3] } });
  return store.doc;
}
const zipOf = async (files: Record<string, unknown>) => {
  const z = new JSZip();
  for (const [k, v] of Object.entries(files)) z.file(k, typeof v === 'string' ? v : JSON.stringify(v));
  return z.generateAsync({ type: 'uint8array' });
};
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e as ObmError).code);
const manifest = { format: 'openbim-kr/obm', version: 1, app: 'x', savedAt: 'x' };

describe('.obm', () => {
  it('저장했다 열면 모델이 그대로 (모든 레시피·레벨·뷰·한글)', async () => {
    const doc = fullModel();
    const back = await unpackObm(await packObm(doc, 'test'));
    expect(back).toEqual(doc);
    expect(new ModelStore(back, createDefaultRegistry()).issues).toEqual([]);
  });
  it('묶음 안에 manifest.json과 model.json', async () => {
    const z = await JSZip.loadAsync(await packObm(createEmptyModel(), 'OpenBIM-KR', new Date(0)));
    expect(JSON.parse(await z.file('manifest.json')!.async('string'))).toEqual({ format: 'openbim-kr/obm', version: 1, app: 'OpenBIM-KR', savedAt: '1970-01-01T00:00:00.000Z' });
    expect(Object.keys(z.files).sort()).toEqual(['manifest.json', 'model.json']);
  });
  it('다른 파일·새 버전·손상된 파일은 까닭을 구분해 거부', async () => {
    const doc = createEmptyModel();
    expect(await code(unpackObm(new TextEncoder().encode('hello')))).toBe('notObm');
    expect(await code(unpackObm(await zipOf({ 'a.txt': 'x' })))).toBe('notObm');
    expect(await code(unpackObm(await zipOf({ 'manifest.json': { ...manifest, version: 2 }, 'model.json': doc })))).toBe('tooNew');
    expect(await code(unpackObm(await zipOf({ 'manifest.json': manifest, 'model.json': { ...doc, version: 99 } })))).toBe('tooNew');
    expect(await code(unpackObm(await zipOf({ 'manifest.json': manifest })))).toBe('damaged');
    expect(await code(unpackObm(await zipOf({ 'manifest.json': manifest, 'model.json': '{"a":' })))).toBe('damaged');
    expect(await code(unpackObm(await zipOf({ 'manifest.json': manifest, 'model.json': { ...doc, entities: { x: 1 } } })))).toBe('damaged');
  });
  it('버전 이전은 한 단계씩 차례로', () => {
    const up = { 1: (d: object) => ({ ...d, log: ['1→2'] }), 2: (d: object) => ({ ...d, log: [...(d as { log: string[] }).log, '2→3'] }) };
    expect(migrateModel({ version: 1 }, up, 3)).toEqual({ version: 3, log: ['1→2', '2→3'] });
    expect(() => migrateModel({ version: 1 }, {}, 2)).toThrow();
    expect(() => migrateModel({}, {}, 1)).toThrow();
  });
});
