import { describe, expect, it } from 'vitest';
import { GRID_DEFAULT, gridSettings } from '../../src/ui/gridPlane';
import { span } from '../../src/ui/measureTool';

describe('그리드 설정', () => {
  it('저장해 둔 값에서 쓸 수 있는 것만 읽는다', () => {
    expect(gridSettings(null)).toEqual(GRID_DEFAULT);
    expect(gridSettings({ spacing: 300, ink: 99, on3d: false })).toEqual({ ...GRID_DEFAULT, spacing: 300, on3d: false });
    expect(gridSettings({ spacing: 0 }).spacing).toBe(1000);
  });
});
describe('줄자', () => {
  it('정면으로 볼 때는 앞뒤 거리를 뺀다', () => {
    expect(span([0, 0, 0], [3000, 4000, 1200], null).length).toBeCloseTo(Math.hypot(3000, 4000, 1200));
    expect(span([0, 0, 0], [3000, 4000, 1200], [0, 0, 1])).toEqual({ d: [3000, 4000, 0], length: 5000 });
  });
});
