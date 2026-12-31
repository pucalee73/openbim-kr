// 일조시간 계산 (결정사항 2026-12-31 (4))
import { describe, expect, it } from 'vitest';
import { solarSite, sunPosition } from '../../src/geometry/sun';
import { litMinutes, measured, ruleOf, spans, sunMinutes, SUN_RULES } from '../../src/geometry/sunHours';
import { TriTree } from '../../src/geometry/triTree';
import type { Vec3 } from '../../src/geometry/workPlane';

const site = solarSite(undefined);
const winter = { month: 12, day: 22, solar: true };
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const v = (i: number) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  return [[0, 1, 3], [0, 3, 2], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 3, 7], [1, 7, 5]].flat().flatMap(v);
}
const south: Vec3 = [0, -1, 0];

describe('삼각형 나무', () => {
  it('하나씩 모두 살핀 것과 답이 같다', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const tris = Array.from({ length: 400 }, () => { const c = [rnd() * 1000, rnd() * 1000, rnd() * 1000]; return [0, 1, 2].flatMap(() => c.map((x) => x + rnd() * 80)); });
    const tree = new TriTree(tris.flat());
    const single = tris.map((t) => new TriTree(t));
    let hits = 0;
    for (let i = 0; i < 600; i++) {
      const o: Vec3 = [rnd() * 1000, rnd() * 1000, rnd() * 1000];
      const d: Vec3 = i % 5 ? [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5] : [0, i % 2 ? 1 : -1, 0];
      const want = single.some((t) => t.hit(o, d));
      hits += want ? 1 : 0;
      expect(tree.hit(o, d)).toBe(want);
    }
    expect(hits).toBeGreaterThan(30);
    expect(hits).toBeLessThan(570);
    expect(new TriTree([]).hit([0, 0, 0], [0, 0, 1])).toBe(false);
  });
});

describe('일조시간', () => {
  it('진태양시 12시에 해가 정남에 온다', () => {
    expect(sunPosition(site, { month: 12, day: 22, minute: 720 }, true).azimuth).toBeCloseTo(180, 6);
    expect(sunPosition(site, { month: 12, day: 22, minute: 720 }).azimuth).toBeLessThan(175);
  });
  it('가리는 것이 없는 남향 면은 종일, 북향 면은 0', () => {
    const suns = sunMinutes(site, winter);
    const none = new TriTree([]);
    const all = litMinutes(none, [0, 0, 0], south, suns);
    expect(SUN_RULES.map((r) => measured(all, r))).toEqual([360, 480]);
    expect(SUN_RULES.map((r) => measured(litMinutes(none, [0, 0, 0], [0, 1, 0], suns), r))).toEqual([0, 0]);
    // 동향: 정오까지
    expect(measured(litMinutes(none, [0, 0, 0], [1, 0, 0], suns), ruleOf('sum'))).toBe(240);
  });
  it('남쪽에 담이 있으면: 해가 담을 넘는 때를 식으로 푼 것과 1분 안에서 같다', () => {
    // 끝없이 긴 담: 남쪽 20 m, 높이 9 m. 해의 남북 방향 고도(tan h / cos A)가 9/20을 넘을 때만 든다
    const suns = sunMinutes(site, winter);
    const wall = new TriTree(box(-1e6, -20200, -1000, 1e6, -20000, 9000));
    const lit = litMinutes(wall, [0, 0, 0], south, suns);
    const over = (m: number) => { const p = sunPosition(site, { month: 12, day: 22, minute: m }, true); const r = Math.PI / 180; return Math.tan(p.altitude * r) / Math.cos((180 - p.azimuth) * r) > 9 / 20.2 && Math.tan(p.altitude * r) / Math.cos((180 - p.azimuth) * r) > 9 / 20; };
    let want = 0;
    for (let m = 480; m < 960; m++) if (over(m + 0.5)) want++;
    expect(Math.abs(measured(lit, ruleOf('sum')) - want)).toBeLessThanOrEqual(1);
    // 정오를 가운데로 대칭
    const [s] = spans(lit);
    expect(Math.abs(s![0] + s![1] - 1440)).toBeLessThanOrEqual(1);
  });
  it('탑 하나가 지나가면 연속은 끊기고 합계는 그만큼만 준다. 듬성듬성 본 것도 같다', () => {
    const suns = sunMinutes(site, winter);
    const tower = new TriTree(box(-3000, -30000, 0, 3000, -20000, 60000));
    const lit = litMinutes(tower, [0, 0, 1000], south, suns);
    expect(spans(lit)).toHaveLength(2);
    const [run, sum] = SUN_RULES.map((r) => measured(lit, r));
    expect(sum).toBeGreaterThan(400);
    expect(sum).toBeLessThan(480);
    expect(run).toBeLessThan(180);
    expect(litMinutes(tower, [0, 0, 1000], south, suns, 6)).toEqual(lit);
  });
});
