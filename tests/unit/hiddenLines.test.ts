// 고른 선만 숨기기 (결정사항 2026-12-31 (2)): 저장한 선을 지금의 모서리로 찾고, 그리는 선분에서 덜어 낸다
import { describe, expect, it } from 'vitest';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { lineCut, resolveLine, sameLine, withoutLines } from '../../src/geometry/lineCut';
import type { Vec3 } from '../../src/geometry/workPlane';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';

const cut = (segs: number[], ...lines: Vec3[][]) => {
  const r = withoutLines(segs, 0, lines.map((l) => lineCut(l)));
  return r && [...r].map((v) => Math.round(v * 100) / 100);
};

describe('선분에서 덜어 내기', () => {
  it('겹친 자리만 없어지고, 거꾸로 그린 선과 잘게 나뉜 선도 같다. 닿지 않으면 그대로(null)', () => {
    const line: Vec3[] = [[1000, 0, 0], [2000, 0, 0]];
    expect(cut([0, 0, 0, 3000, 0, 0], line)).toEqual([0, 0, 0, 1000, 0, 0, 2000, 0, 0, 3000, 0, 0]);
    expect(cut([3000, 0, 0, 0, 0, 0], line)).toEqual([3000, 0, 0, 2000, 0, 0, 1000, 0, 0, 0, 0, 0]);
    expect(cut([1000, 0, 0, 1400, 0, 0, 1400, 0, 0, 2000, 0, 0, 5, 5, 5, 6, 6, 6], line)).toEqual([5, 5, 5, 6, 6, 6]);
    for (const other of [[0, 1, 0, 3000, 1, 0], [1500, 0, 0, 1500, 900, 0], [2000, 0, 0, 3000, 0, 0]]) expect(cut(other, line)).toBeNull();
  });
  it('원호: 그 호 위의 토막만. 같은 원의 다른 쪽과 줄(현)은 남는다', () => {
    const at = (d: number): Vec3 => [1000 * Math.cos((d * Math.PI) / 180), 1000 * Math.sin((d * Math.PI) / 180), 0];
    const ring = Array.from({ length: 72 }, (_, i) => [...at(i * 5), ...at(i * 5 + 5)]).flat();
    expect(cut(ring, [at(0), at(90), at(180)])!.length / 6).toBe(36);
    expect(cut(ring, [at(180), at(90), at(0)])!.length / 6).toBe(36);
    expect(cut(ring, [at(270), at(0), at(90)])!.filter((_, i) => i % 6 === 0).every((x) => x <= 0.01)).toBe(true);
    expect(cut([...at(0), ...at(180)], [at(0), at(90), at(180)])).toBeNull();
  });
  it('길이가 달라져도 같은 모서리를 찾고, 없으면 저장한 그대로', () => {
    const saved: Vec3[] = [[0, 0, 0], [1000, 0, 0]];
    const longer = { owner: 'a', pts: [[-500, 0, 0], [4000, 0, 0]] as Vec3[] };
    expect(resolveLine(saved, [longer, { owner: 'a', pts: [[0, 0, 0], [0, 900, 0]] }])).toEqual([longer.pts]);
    expect(resolveLine(saved, [])).toEqual([saved]);
    expect(sameLine(saved, [[0, 10, 0], [1000, 10, 0]])).toBe(false);
  });
});

describe('view.hideLines', () => {
  it('숨기고, 겹쳐 넣지 않고, 요소를 옮기고 돌리면 따라가고, 다시 보인다', () => {
    const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
    const ex = new CommandExecutor(store, createDefaultCommands());
    const run = (command: string, args: any): any => {
      const r = ex.execute<any>({ command, args });
      if (!r.ok) throw new Error(JSON.stringify(r));
      return r.result;
    };
    const q = store.query();
    const viewId = q.views()[0]!.id;
    const { elementId } = run('extrusion.create', { levelId: q.levels()[0]!.id, profile: [[0, 0], [1000, 0], [1000, 500], [0, 500]], height: 300 });
    const line = { elementId, pts: [[0, 0, 300], [1000, 0, 300]] };
    run('view.hideLines', { viewId, hide: [line] });
    expect(run('view.hideLines', { viewId, hide: [{ elementId, pts: [[1000, 0, 300], [0, 0, 300]] }] }).count).toBe(1);
    const now = () => store.query().get(viewId, 'view')!.hiddenLines?.map((l) => l.pts);
    run('elements.move', { ids: [elementId], delta: [100, 200, 50] });
    expect(now()).toEqual([[[100, 200, 300], [1100, 200, 300]]]); // 높이는 요소를 따라간다
    run('elements.rotate', { ids: [elementId], center: [100, 200], angle: 90 });
    expect(now()).toEqual([[[100, 200, 300], [100, 1200, 300]]]);
    run('elements.mirror', { ids: [elementId], axis: [[0, 0], [0, 1]], copy: false });
    expect(now()).toEqual([[[-100, 200, 300], [-100, 1200, 300]]]);
    run('view.edit', { viewId, name: '새 이름' });
    expect(now()).toHaveLength(1);
    expect(ex.execute({ command: 'view.hideLines', args: { viewId, hide: [{ elementId: viewId, pts: line.pts }] } as never })).toMatchObject({ ok: false });
    run('view.hideLines', { viewId, unhide: 'all' });
    expect(now()).toBeUndefined();
    store.undo();
    expect(now()).toHaveLength(1);
  });
});
