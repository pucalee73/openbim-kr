// 구성(구조·내부마감·외부마감·구분없음): 속성, 구성별 형상 나누기, 뷰 필터
import { PART_ROLES } from '../../src/model/types';
import { OcctKernel } from 'occt-wasm';
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { mergeResults } from '../../src/geometry/kernel';
import { buildSolid } from '../../src/geometry/occt/buildSolid';
import { packObm, readModel, unpackObm } from '../../src/io/obm';
import { createEmptyModel, normalizeForms, type InPlaceFormInput } from '../../src/model/factory';
import { elementParts, partJobs } from '../../src/model/forms';
import { derivedGlobalId, isGlobalId, newGlobalId } from '../../src/model/globalId';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import type { Point2 } from '../../src/model/types';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const setup = () => {
  const registry = createDefaultRegistry();
  const store = new ModelStore(createEmptyModel(), registry);
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object) => {
    const r = ex.execute<any>({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  };
  return { registry, store, ex, run, levelId: store.query().levels()[0]!.id };
};
/** 벽 단면: 구조 200, 외부마감 100, 내부마감 20. 창 보이드 */
const wall: InPlaceFormInput[] = [
  { profile: rect(0, 0, 4000, 200), end: 3000 },
  { profile: rect(0, -100, 4000, 0), end: 3000, part: 'exterior' },
  { profile: rect(0, 200, 4000, 220), end: 2400, part: 'interior' },
  { void: true, profile: rect(1000, -500, 2000, 500), start: 900, end: 2100 },
];

const BASE = { part: 'structure', material: null, defaults: () => null } as const;

describe('구조·마감 구분', () => {
  it('구성별로 나눠 계산: 보이드는 모두 자르고, 구성을 정한 보이드는 그 구성만', async () => {
    const k = await OcctKernel.init();
    const vol = (forms: InPlaceFormInput[]) => Object.fromEntries(partJobs(normalizeForms(forms), BASE).map((p) => [p.part, Math.round(buildSolid(k, { forms: p.forms }).volume / 1e3) / 1e6]));
    const [open, area] = [1.2, 12];
    expect(vol(wall)).toEqual({ structure: (area - open) * 0.2, interior: 0.168, exterior: 1.08 });
    // 외부마감만 파내기
    expect(vol([...wall.slice(0, 3), { ...wall[3]!, part: 'exterior' }])).toEqual({ structure: 2.4, interior: 0.192, exterior: 1.08 });
    // 겹치면 구조가 이긴다: 외부마감이 구조 자리까지 덮어도 물량이 겹치지 않는다
    expect(vol([wall[0]!, { profile: rect(-100, -100, 4100, 300), end: 3000, part: 'exterior' }])).toEqual({ structure: 2.4, exterior: 2.64 });
    // 맞닿기만 한 것은 서로 파내지 않는다
    expect(partJobs(normalizeForms(wall), BASE).map((p) => p.forms.length)).toEqual([2, 2, 2]);
    const whole = mergeResults(partJobs(normalizeForms(wall), BASE).map((p) => buildSolid(k, { forms: p.forms })));
    expect(whole.volume / 1e9).toBeCloseTo(2.16 + 0.168 + 1.08, 6);
    expect(Math.max(...whole.indices)).toBe(whole.positions.length / 3 - 1);
  }, 60_000);

  it('명령: 만들 때·여러 개 한 번에·형상마다. 복사해도 남고, 모르는 값은 거부', () => {
    const { registry, store, ex, run, levelId } = setup();
    const a = run('extrusion.create', { levelId, profile: rect(0, 0, 1000, 1000), height: 3000, part: 'structure' }).elementId;
    const b = run('inPlace.create', { levelId, forms: wall }).elementId;
    const parts = (id: any) => elementParts(store.query().get(id, 'element')!, registry, store.query()).map((p) => p.part);
    expect([parts(a), parts(b)]).toEqual([['structure'], ['interior', 'exterior', 'none']]);
    run('elements.setPart', { ids: [a, b], part: 'structure' });
    expect(parts(b)).toEqual(['structure', 'interior', 'exterior']); // 따로 정한 형상은 그대로
    const c = run('elements.copy', { ids: [b], delta: [5000, 0] }).elementIds[0];
    expect(parts(c)).toEqual(parts(b));
    store.undo();
    run('params.set', { id: a, params: { part: 'exterior' } });
    expect(parts(a)).toEqual(['exterior']);
    expect(ex.execute({ command: 'params.set', args: { id: a, params: { part: '구조' } } }).ok).toBe(false);
    expect(ex.execute({ command: 'elements.setPart', args: { ids: [a], part: 'finish' } }).ok).toBe(false);
    run('elements.setPart', { ids: [a], part: 'none' });
    expect(store.query().get(a, 'element')!.params).toEqual({ height: 3000 });
  });

  it('뷰 필터: 순서를 맞추고, 비었거나 전부면 필터 없음. .obm에 남는다', async () => {
    const { store, run } = setup();
    const id = store.query().views()[0]!.id;
    const view = () => store.query().get(id, 'view')!;
    run('view.edit', { viewId: id, showParts: ['exterior', 'structure'], dimOthers: true });
    expect([view().showParts, view().dimOthers]).toEqual([['structure', 'exterior'], true]);
    const back = await unpackObm(await packObm(store.doc, 'test'));
    expect(back.entities[id]).toEqual(view());
    run('view.edit', { viewId: id, name: '구조 보기' }); // 다른 것을 바꿔도 그대로
    expect(view().showParts).toEqual(['structure', 'exterior']);
    run('view.edit', { viewId: id, showParts: ['none', 'structure', 'interior', 'exterior'] });
    expect(view().showParts).toEqual(['structure', 'interior', 'exterior', 'none']);
    run('view.edit', { viewId: id, showParts: [...PART_ROLES].reverse() });
    expect('showParts' in view()).toBe(false);
    run('view.edit', { viewId: id, showParts: ['structure'], dimOthers: false });
    run('view.edit', { viewId: id, showParts: null });
    expect([view().showParts, view().dimOthers]).toEqual([undefined, undefined]);
  });

  it('뷰에서 숨기기: 더하고 빼고, 모르는 id는 거부, 지운 요소는 다음에 바꿀 때 턴다', () => {
    const { store, ex, run, levelId } = setup();
    const box = () => run('extrusion.create', { levelId, profile: rect(0, 0, 1000, 1000), height: 3000 }).elementId as string;
    const [a, b, c] = [box(), box(), box()];
    const id = store.query().views()[0]!.id;
    const hidden = () => store.query().get(id, 'view')!.hidden;
    run('view.edit', { viewId: id, hide: [a, b] });
    run('view.edit', { viewId: id, hide: [b, c], unhide: [a] });
    expect(hidden()).toEqual([b, c]);
    expect(ex.execute({ command: 'view.edit', args: { viewId: id, hide: [levelId] } }).ok).toBe(false);
    run('elements.delete', { ids: [b] });
    run('view.edit', { viewId: id, hide: [a] });
    expect(hidden()).toEqual([c, a]);
    run('view.edit', { viewId: id, unhide: [a, c] });
    expect(hidden()).toBeUndefined();
  });

  it('버전 17 문서: 구분없음을 보던 뷰는 창호도 본다. 구조만 보던 뷰는 그대로', () => {
    const { store, run } = setup();
    const [a, b] = store.query().views().map((v) => v.id);
    run('view.edit', { viewId: a, showParts: ['structure', 'none'] });
    run('view.edit', { viewId: b, showParts: ['structure'] });
    const up = readModel(JSON.parse(JSON.stringify({ ...store.doc, version: 17 })));
    expect([a, b].map((id) => (up.entities[id!] as any).showParts)).toEqual([['structure', 'fenestration', 'none'], ['structure']]);
  });

  it('부분의 GlobalId는 늘 같고 서로 다르다', () => {
    const id = newGlobalId();
    const [s, e] = [derivedGlobalId(id, 'structure'), derivedGlobalId(id, 'exterior')];
    expect([isGlobalId(s), isGlobalId(e), s === e, s === derivedGlobalId(id, 'structure')]).toEqual([true, true, false, true]);
  });
});
