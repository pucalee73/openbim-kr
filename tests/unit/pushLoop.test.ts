import { describe, expect, it } from 'vitest';
import { edgeFace, pushLoopEdge } from '../../src/geometry/pushLoop';
import { arcInfo, bulgeOf, bulgeThrough, loopArea, type Loop } from '../../src/model/profile';

const near = (a: readonly unknown[], b: readonly number[]) => b.forEach((v, i) => expect(a[i] as number).toBeCloseTo(v, 1));

describe('옆면 밀기', () => {
  it('사선: 이웃 변의 방향을 지킨 채 평행하게. 옆 변끼리 만나는 자리를 넘으면 안 된다', () => {
    const trap: Loop = [[0, 0], [4000, 0], [3000, 2000], [1000, 2000]];
    const r = pushLoopEdge(trap, 1, 500)!; // 오른쪽 사선
    near(r[1]!, [4000 + 500 * Math.sqrt(1.25), 0]);
    near(r[2]!, [3000 + 500 * Math.sqrt(1.25), 2000]);
    expect(pushLoopEdge(trap, 2, 1500)).not.toBeNull();
    expect(pushLoopEdge(trap, 2, 2500)).toBeNull(); // 꼭짓점(높이 4000)을 지나침
  });
  it('아치: 양옆이 나란한 직선이면 호를 그대로 옮긴다', () => {
    const arch: Loop = [[0, 0], [2000, 0], [2000, 2000, bulgeThrough([2000, 2000], [0, 2000], [1000, 2600])], [0, 2000]];
    const before = arcInfo(arch[2]!, arch[3]!, bulgeOf(arch[2]!)).radius;
    const r = pushLoopEdge(arch, 2, 300)!;
    near(r[2]!, [2000, 2300]);
    near(r[3]!, [0, 2300]);
    expect(arcInfo(r[2]!, r[3]!, bulgeOf(r[2]!)).radius).toBeCloseTo(before, 0);
    // 호 옆의 직선도 민다
    const w = pushLoopEdge(arch, 1, 100)!;
    expect(w[1]![0]).toBeCloseTo(2100, 1);
    expect(loopArea(w)).toBeGreaterThan(loopArea(arch));
  });
  it('둥근 모서리: 접한 채 반지름이 바뀐다', () => {
    const k = Math.tan(Math.PI / 8);
    const l: Loop = [[0, 0], [2000, 0], [2000, 1500, k], [1500, 2000], [0, 2000]];
    const r = pushLoopEdge(l, 2, 100)!; // 바깥으로 = 반지름이 준다
    const c = arcInfo(r[2]!, r[3]!, bulgeOf(r[2]!));
    expect(c.radius).toBeCloseTo(500 - 100 / (Math.SQRT2 - 1), 0);
    expect(r[2]![0]).toBeCloseTo(2000, 1);
    expect(r[3]![1]).toBeCloseTo(2000, 1);
    expect(pushLoopEdge(l, 2, 400)).toBeNull();
  });
  it('오목한 호의 바깥은 중심 쪽', () => {
    const l: Loop = [[0, 0], [2000, 0], [2000, 2000], [1500, 2000, bulgeThrough([1500, 2000], [500, 2000], [1000, 1700])], [500, 2000], [0, 2000]];
    expect(edgeFace(l, 3).n[1]).toBeCloseTo(1, 3);
    const r = pushLoopEdge(l, 3, 50)!;
    expect(loopArea(r)).toBeGreaterThan(loopArea(l));
  });
});
