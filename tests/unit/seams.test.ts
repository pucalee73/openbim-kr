// 이음선·높이 나뉨 자리의 선 지우기
import { expect, it } from 'vitest';
import { withoutSeams, withoutSplits } from '../../src/geometry/seams';

it('겹친 가로선은 위아래 모두 지우고, 한쪽만 있는 부분은 남긴다. 다른 높이는 그대로', () => {
  const s = (y0: number, y1: number, z = 2400) => [1000, y0, z, 1000, y1, z];
  // 삼각형마다 다르게 쪼개진 선
  expect(withoutSplits([...s(3869, 3862.8), ...s(3859.5, 3862.8), ...s(3869, 3861.1), ...s(3859.5, 3861.1)], [2400])).toEqual([]);
  expect(withoutSplits([...s(0, 100), ...s(0, 60), ...s(0, 100, 3000)], [2400])).toEqual([...s(0, 100, 3000), ...s(60, 100)]);
});

it('이음선 위의 선만, 겹친 만큼만', () => {
  const seam = { p: [10, 0], q: [20, 0], z0: 0, z1: 100, flat: false, caps: false } as const;
  expect(withoutSeams([0, 0, 50, 30, 0, 50], [seam], 'cut')).toEqual([0, 0, 50, 10, 0, 50, 20, 0, 50, 30, 0, 50]);
  expect(withoutSeams([15, 0, 0, 15, 0, 100], [seam], 'cut')).toEqual([]);
  expect(withoutSeams([10, 0, 0, 10, 0, 100], [seam], 'edge')).toHaveLength(6); // 모서리의 세로선은 남는다
  expect(withoutSeams([10, 0, 0, 10, 0, 100], [{ ...seam, flat: true }], 'edge')).toEqual([]);
});
