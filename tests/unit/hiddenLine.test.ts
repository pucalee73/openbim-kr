import { describe, expect, it } from 'vitest';
import { HiddenLine, type CutPlane, type ViewAxes } from '../../src/geometry/hiddenLine';

const TOP: ViewAxes = { u: [1, 0, 0], v: [0, 1, 0], back: [0, 0, 1] };
/** 직육면체의 삼각형 12개 */
function box([x0, y0, z0]: readonly number[], [x1, y1, z1]: readonly number[]) {
  const v = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1] as number[];
  const index = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { pos: v, index, start: 0, count: 36, z: 0 };
}
const spans = (h: HiddenLine, a: readonly [number, number, number], b: readonly [number, number, number]) => h.visible(a, b).map((s) => s.map((x) => Math.round(x)));

describe('가려진 선 지우기', () => {
  it('위의 상자에 가린 가운데만 잘린다', () => {
    const h = new HiddenLine(TOP, [], null);
    h.add(box([1000, -500, 1000], [2000, 500, 1200]));
    expect(spans(h, [0, 0, 0], [3000, 0, 0])).toEqual([[0, 0, 1000, 0], [2000, 0, 3000, 0]]);
    // 상자 위에 놓인 선과 상자 자신의 윗모서리는 다 보인다
    expect(spans(h, [0, 0, 1200], [3000, 0, 1200])).toEqual([[0, 0, 3000, 0]]);
    expect(spans(h, [1000, -500, 1200], [2000, -500, 1200])).toEqual([[1000, -500, 2000, -500]]);
    // 위에서 본 세로 모서리는 점
    expect(spans(h, [1000, -500, 1000], [1000, -500, 1200])).toEqual([]);
  });

  it('절단면 위는 버리고, 잘린 벽의 밑은 가린다', () => {
    const cut: CutPlane = { n: [0, 0, -1], c: 1200 };
    const h = new HiddenLine(TOP, [cut, { n: [0, 0, 1], c: 0 }], cut);
    h.add(box([1000, -500, 0], [2000, 500, 3000])); // 잘린 벽
    h.add(box([4000, -500, 2000], [5000, 500, 2200])); // 절단면보다 높아 가리지 않는다
    // 벽의 밑면과 같은 높이의 바닥 모서리: 벽 속에 든 부분은 보이지 않는다
    expect(spans(h, [0, 0, 0], [6000, 0, 0])).toEqual([[0, 0, 1000, 0], [2000, 0, 6000, 0]]);
    expect(spans(h, [0, 0, 2500], [6000, 0, 2500])).toEqual([]);
  });

  it('비스듬한 면에서도 앞뒤를 가린다', () => {
    const h = new HiddenLine(TOP, [], null);
    // x가 커질수록 높아지는 삼각형 (z = x)
    h.add({ pos: [0, -1000, 0, 2000, -1000, 2000, 2000, 1000, 2000, 0, 1000, 0], index: [0, 1, 2, 0, 2, 3], start: 0, count: 6, z: 0 });
    const [s] = h.visible([0, 0, 1000], [2000, 0, 1000]);
    expect(s![0]).toBe(0);
    expect(Math.abs(s![2] - 1000)).toBeLessThan(2);
  });
});
