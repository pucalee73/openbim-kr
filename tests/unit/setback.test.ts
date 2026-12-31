// 정북 방향 높이 제한 (결정사항 2026-12-31 (5))
import { describe, expect, it } from 'vitest';
import { distanceFor, envelope, overLimit, setback, type Lot, type SetbackRule } from '../../src/geometry/setback';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CommandExecutor } from '../../src/commands/executor';
import { createEmptyModel } from '../../src/model/factory';
import { createDefaultRegistry } from '../../src/model/parameters';
import { ModelStore } from '../../src/model/store';
import rules from '../../src/knowledge/setbackRules.json';

const rule = rules[0] as unknown as SetbackRule;
const old = rules[1] as unknown as SetbackRule;
const lot = (pts: [number, number][]): Lot => ({ pts, edges: pts.map((_, i) => i) });
const square = lot([[0, 0], [20000, 0], [20000, 30000], [0, 30000]]);
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] => {
  const v = (i: number) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  return [[0, 1, 3], [0, 3, 2], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 3, 7], [1, 7, 5]].flat().flatMap(v);
};
/** 그 자리에 지을 수 있는 높이 */
function limit(l: Lot, north: number, r: SetbackRule, x: number, y: number, sides = [] as Parameters<typeof setback>[3]): number | null {
  const s = setback(l, north, r, sides);
  const [u, v] = s.local(x, y);
  const z = s.zones.find((o) => o.poly.every((p, i) => { const q = o.poly[(i + 1) % o.poly.length]!; return (q[0] - p[0]) * (v - p[1]) - (q[1] - p[1]) * (u - p[0]) >= -1e-3; }));
  return z ? Math.round(z.h[0] * u + z.h[1] * v + z.h[2]) : null;
}

describe('높이 제한', () => {
  it('높이마다의 거리: 개정 전과 후', () => {
    expect([3000, 10000, 10001, 17000, 17001, 24000].map((h) => Math.round(distanceFor(rule, h)))).toEqual([1500, 1500, 5000, 5000, 8501, 12000]);
    expect([3000, 10000, 12000, 17000].map((h) => distanceFor(old, h))).toEqual([1500, 1500, 6000, 8500]);
  });
  it('북쪽 경계선에서 떨어진 만큼 높아진다', () => {
    const at = (d: number, r = rule) => limit(square, 0, r, 10000, 30000 - d);
    expect([1000, 2000, 4900, 5100, 8400, 9000, 20000].map((d) => at(d))).toEqual([0, 10000, 10000, 17000, 17000, 18000, 40000]);
    expect([1000, 4900, 5100, 8400].map((d) => at(d, old))).toEqual([0, 10000, 10200, 16800]);
  });
  it('비스듬한 경계선은 수직이 아니라 정북 방향으로 잰다. 진북이 돌면 재는 변도 바뀐다', () => {
    const slant = lot([[0, 0], [20000, 0], [20000, 20000], [0, 30000]]);
    // x = 10000에서 경계선은 y = 25000
    expect(limit(slant, 0, rule, 10000, 15000)).toBe(20000);
    // 진북이 시계 방향 90° = 도면의 오른쪽
    expect(limit(square, 90, rule, 10000, 15000)).toBe(20000);
    expect(setback(square, 90, rule).facing).toEqual([1]);
    expect(setback(square, 0, rule).facing).toEqual([2]);
    expect(setback(square, 180, rule).facing).toEqual([0]);
    expect(setback(square, 20, rule).facing).toEqual([1, 2]);
  });
  it('ㄱ자 대지는 북쪽으로 처음 만나는 경계선까지. 도로 건너편과 받지 않는 변', () => {
    const ell = lot([[0, 0], [20000, 0], [20000, 10000], [10000, 10000], [10000, 30000], [0, 30000]]);
    expect(limit(ell, 0, rule, 15000, 0.5)).toBe(20000 - 1);
    expect(limit(ell, 0, rule, 5000, 10000)).toBe(40000);
    expect(limit(square, 0, rule, 10000, 29000, [{ edge: 2, beyond: 8000 }])).toBe(18000);
    expect(limit(square, 0, rule, 10000, 29000, [{ edge: 2, exempt: true }])).toBeNull();
    // 기운 변의 도로: 너비는 변에 수직, 거리는 정북으로
    const slant = lot([[0, 0], [20000, 0], [20000, 10000], [0, 30000]]);
    expect(limit(slant, 0, rule, 10000, 10000, [{ edge: 2, beyond: 10000 }])).toBe(Math.round(2 * (10000 + 10000 * Math.SQRT2)));
  });
  it('그리는 면: 계단과 사선이 모두 있고, 가장 높은 곳이 맞다', () => {
    const e = envelope(setback(square, 0, rule), rule, 500);
    const zs = e.faces.flat().map((p) => p[2]);
    expect(Math.min(...zs)).toBeCloseTo(500);
    expect(Math.max(...zs)).toBeCloseTo(60500);
    expect([...new Set(e.marks.map((m) => m.d))]).toEqual([1500, 5000, 8500]);
    expect(e.faces.filter((f) => new Set(f.map((p) => Math.round(p[1]))).size === 1)).toHaveLength(2); // 수직면 둘
  });
});

describe('넘은 부분', () => {
  const s = setback(square, 0, rule);
  const over = (b: number[]) => { const o = overLimit(s, rule, 0, b); return o && [Math.round(o.height), Math.round(o.short)]; };
  it('딱 맞춰 지은 것은 넘지 않는다', () => {
    expect(over(box(1000, 5000, 0, 19000, 28500, 10000))).toBeNull();
    expect(over(box(1000, 5000, 0, 19000, 25000, 17000))).toBeNull();
    expect(over(box(1000, 5000, 0, 19000, 20000, 20000))).toBeNull();
  });
  it('넘은 높이와 모자란 거리를 잰다', () => {
    expect(over(box(1000, 5000, 0, 19000, 27000, 12000))).toEqual([2000, 2000]);
    expect(over(box(1000, 5000, 0, 19000, 29000, 3000))).toEqual([3000, 500]);
    expect(over(box(1000, 5000, 0, 19000, 20000, 21000))).toEqual([1000, 500]);
    // 넘은 부분만 남는다: 12 m 건물에서 10 m 위, 북쪽 5 m 안
    const o = overLimit(s, rule, 0, box(1000, 5000, 0, 19000, 27000, 12000))!;
    expect(Math.min(...o.tris.filter((_, i) => i % 3 === 2))).toBeGreaterThanOrEqual(10000);
    expect(Math.min(...o.tris.filter((_, i) => i % 3 === 1))).toBeGreaterThanOrEqual(25000);
  });
  it('지표면이 높아지면 그만큼 봐준다. 대지의 남쪽은 상관없다', () => {
    expect(overLimit(s, rule, 2000, box(1000, 5000, 0, 19000, 27000, 12000))).toBeNull();
    expect(over(box(1000, 0, 0, 19000, 9000, 40000))).toBeNull();
  });
});

describe('명령', () => {
  const store = new ModelStore(createEmptyModel(), createDefaultRegistry());
  const ex = new CommandExecutor(store, createDefaultCommands());
  const run = (command: string, args: object) => ex.execute({ command, args } as never).ok;
  const site = () => store.query().all('site')[0]!;
  it('경계선이 있어야 켜지고, 모양을 바꿔도 남은 변의 도로는 지킨다', () => {
    expect(run('site.setSetback', {})).toBe(false);
    expect(run('site.setBoundary', { profile: [[0, 0], [20000, 0], [20000, 30000], [0, 30000]] })).toBe(true);
    expect(run('site.setSides', { sides: [{ edge: 4 }] })).toBe(false);
    expect(run('site.setSides', { sides: [{ edge: 2, beyond: 6000 }, { edge: 0, exempt: true }] })).toBe(true);
    // 남쪽에 꼭짓점을 더하면 북쪽 변의 번호가 바뀐다
    expect(run('site.setBoundary', { profile: [[0, 0], [10000, -2000], [20000, 0], [20000, 30000], [0, 30000]] })).toBe(true);
    expect(site().boundarySides).toEqual([{ edge: 3, beyond: 6000 }]);
    expect(run('site.setBoundary', { profile: [[0, 0], [100, 0]] })).toBe(false);
  });
  it('조례 값으로 고치고, 기준을 바꾸면 그 숫자가 들어간다', () => {
    expect(run('site.setSetback', {})).toBe(true);
    expect(site().setback).toEqual({ rule: '2026-11', steps: [[10000, 1500], [17000, 5000]], ratio: 0.5 });
    expect(run('site.setSetback', { steps: [[10000, 2000], [17000, 5000]], base: 300 })).toBe(true);
    expect(run('site.setSetback', { hidden: true })).toBe(true);
    expect(site().setback).toMatchObject({ steps: [[10000, 2000], [17000, 5000]], base: 300, hidden: true });
    expect(run('site.setSetback', { steps: [[17000, 5000], [10000, 1500]] })).toBe(false);
    run('site.setSetback', { rule: '2023-09', hidden: false, base: null });
    expect(site().setback).toEqual({ rule: '2023-09', steps: [[10000, 1500]], ratio: 0.5 });
    run('site.setSetback', { off: true });
    expect(site().setback).toBeUndefined();
    run('site.setBoundary', { remove: true });
    expect(site()).not.toHaveProperty('boundary');
    expect(site()).not.toHaveProperty('boundarySides');
  });
});
