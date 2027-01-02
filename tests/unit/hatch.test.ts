// 잘린 면의 해치 (결정사항 2027-01-02 (5))
import { describe, expect, it } from 'vitest';
import { HATCH_PATTERNS, hatchByName, hatchLines, hatchOf, hatchTile, MAX_SEGS } from '../../src/geometry/hatch';
import { closedLoops } from '../../src/io/drawing';
import { fillLoops } from '../../src/ui/fillLoops';
import { createEmptyModel, newMaterial } from '../../src/model/factory';
import { MATERIAL_PRESETS } from '../../src/model/wall';
import { migrateModel } from '../../src/io/obm';

describe('무늬', () => {
  it('모든 무늬가 한 번에 넘기는 선의 수 안에 들고, 칸 밖으로 나가지 않는다', () => {
    for (const p of HATCH_PATTERNS) {
      const t = hatchTile(hatchOf(p));
      if (p === 'empty' || p === 'solid') { expect(t).toBeNull(); continue; }
      expect(t!.segs.length / 4).toBeLessThanOrEqual(MAX_SEGS);
      for (let i = 0; i < t!.segs.length; i += 2) {
        expect(t!.segs[i]!).toBeGreaterThan(-1e-4);
        expect(t!.segs[i]!).toBeLessThan(t!.w + 1e-4);
        expect(t!.segs[i + 1]!).toBeGreaterThan(-1e-4);
        expect(t!.segs[i + 1]!).toBeLessThan(t!.h + 1e-4);
      }
    }
  });
  it('CAD의 해치 선이 화면의 칸과 같은 자리를 지난다', () => {
    for (const p of HATCH_PATTERNS) {
      const t = hatchTile(hatchOf(p));
      if (!t) continue;
      const near = (x: number, y: number) => {
        let d = Infinity;
        for (let i = 0; i < t.segs.length; i += 4) for (const ox of [-t.w, 0, t.w]) for (const oy of [-t.h, 0, t.h]) {
          const [a, b, c, e] = [t.segs[i]! + ox, t.segs[i + 1]! + oy, t.segs[i + 2]! + ox, t.segs[i + 3]! + oy];
          const l = (c - a) ** 2 + (e - b) ** 2;
          const k = l ? Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (e - b)) / l)) : 0;
          d = Math.min(d, Math.hypot(x - a - k * (c - a), y - b - k * (e - b)));
        }
        return d;
      };
      const mod = (v: number, n: number) => v - Math.floor(v / n) * n;
      for (const l of hatchLines(hatchOf(p))) {
        const period = l.dashes.length ? l.dashes[0]! - l.dashes[1]! : t.w;
        const on = l.dashes.length ? l.dashes[0]! : period;
        // 이웃한 줄과 다음 되풀이까지: 선이 있는 자리에는 칸에도 선이 있다
        for (const row of [-3, 0, 1, 2]) for (const turn of [0, 1, 5]) for (const k of [0, 0.5, 1]) {
          const s = turn * period + on * k;
          const [x, y] = [l.base[0] + row * l.offset[0] + s * Math.cos(l.angle), l.base[1] + row * l.offset[1] + s * Math.sin(l.angle)];
          expect(near(mod(x, t.w), mod(y, t.h)), `${p} ${row} ${turn} ${k}`).toBeLessThan(1e-3);
        }
      }
      // 거꾸로: 넓이 1 mm²마다의 선 길이가 같다 (빠뜨린 줄이 없다)
      const length = hatchLines(hatchOf(p)).reduce((n, l) => {
        const across = Math.abs(l.offset[1] * Math.cos(l.angle) - l.offset[0] * Math.sin(l.angle));
        return n + (l.dashes.length ? (l.dashes[0]! || 0.12) / (l.dashes[0]! - l.dashes[1]!) : 1) / across;
      }, 0);
      expect(length, p).toBeCloseTo(t.density, 3);
    }
  });
  it('벽돌은 45도 0.79 mm, 단열재는 엇빗금 0.64 mm (아이디알 1/10 상세도에서 잰 값)', () => {
    const gap = (l: ReturnType<typeof hatchLines>[number]) => Math.abs(l.offset[1] * Math.cos(l.angle) - l.offset[0] * Math.sin(l.angle));
    const brick = hatchLines(hatchByName('벽돌')!);
    expect(brick).toHaveLength(1);
    expect((brick[0]!.angle * 180) / Math.PI).toBeCloseTo(45);
    expect(gap(brick[0]!)).toBeCloseTo(0.79);
    expect(hatchLines(hatchByName('THK100 지정 단열재')!).map(gap).map((x) => x.toFixed(2))).toEqual(['0.64', '0.64']);
  });
});

describe('재료의 이름으로 짐작', () => {
  it.each([
    ['콘크리트', 'solid'], ['THK80 무근콘크리트', 'concrete'], ['경량기포', 'concrete'], ['4인치 시멘트블럭', 'cross'], ['THK20 보호몰탈', 'dots'], ['시멘트몰탈(온수난방)', 'dots'],
    ['우레탄폼 충전', 'triangle'], ['경질우레탄 단열재', 'cross'], ['그라스울', 'cross'], ['유리', 'empty'], ['공기층', 'empty'], ['방수석고보드', 'dashes'], ['THK12 내수합판', 'parallel'],
    ['일반석재', 'broken'], ['지정외장패널', 'double'], ['배합토', 'earth'], ['트렌치 자갈', 'gravel'],
  ])('%s → %s', (name, pattern) => expect(hatchByName(name)?.pattern).toBe(pattern));
  it('모르는 이름은 짐작하지 않는다. null을 주면 무늬를 두지 않는다', () => {
    expect(hatchByName('새 재료')).toBeUndefined();
    expect(newMaterial({ name: '벽돌', cutWeight: 0.1, hatch: null }).hatch).toBeUndefined();
  });
  it('처음 들어 있는 재료', () => {
    const none = Object.keys(MATERIAL_PRESETS).filter((n) => !hatchByName(n));
    expect(none).toEqual(['각상', '스터드']);
  });
});

it('예전 파일을 열면 재료에 해치가 들어간다', () => {
  const doc = createEmptyModel();
  const entities = Object.fromEntries(Object.entries(doc.entities).map(([id, e]) => {
    if (e.kind !== 'material') return [id, e];
    const { hatch: _h, ...rest } = e;
    return [id, rest];
  }));
  const back = migrateModel({ ...doc, version: 46, entities }) as unknown as typeof doc;
  const hatch = Object.values(back.entities).flatMap((e) => (e.kind === 'material' ? [[e.name, e.hatch?.pattern]] : []));
  expect(Object.fromEntries(hatch)).toMatchObject({ 콘크리트: 'solid', 벽돌: 'diagonal', 단열재: 'cross' });
});

describe('잘린 면의 윤곽', () => {
  const box = (x: number, y: number, w: number, h: number) => [[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]] as const;
  const area = (loops: readonly (readonly (readonly [number, number])[])[]) => loops.reduce((n, l) => n + Math.abs(l.reduce((a, p, i) => a + p[0] * l[(i + 1) % l.length]![1] - l[(i + 1) % l.length]![0] * p[1], 0)) / 2, 0);
  it('떨어진 두 네모', () => expect(closedLoops([...box(0, 0, 100, 50), ...box(300, 0, 10, 10)]).map((l) => l.length)).toEqual([4, 4]));
  it('맞닿은 두 조각은 사이의 선 없이 하나로', () => {
    const l = closedLoops([...box(0, 0, 100, 50), ...box(100, 0, 80, 50)]);
    expect(l).toHaveLength(1);
    expect(area(l)).toBeCloseTo(9000);
  });
  it('모서리만 닿아도 닫힌다', () => expect(area(closedLoops([...box(0, 0, 100, 50), ...box(100, 50, 80, 50)]))).toBeCloseTo(9000));
  it('열린 선은 버린다', () => expect(closedLoops([[0, 0, 100, 0], [100, 0, 100, 50]])).toEqual([]));
});

it('잘린 윤곽 채우기: 구멍은 비우고 그 안의 섬은 채운다', () => {
  const sq = (x: number, y: number, s: number): [number, number][] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  const area = (t: readonly (readonly [number, number])[]) => {
    let a = 0;
    for (let i = 0; i < t.length; i += 3) a += Math.abs((t[i + 1]![0] - t[i]![0]) * (t[i + 2]![1] - t[i]![1]) - (t[i + 2]![0] - t[i]![0]) * (t[i + 1]![1] - t[i]![1])) / 2;
    return a;
  };
  expect(area(fillLoops([sq(0, 0, 100), sq(20, 20, 60), sq(40, 40, 20), sq(200, 0, 50)]))).toBeCloseTo(100 ** 2 - 60 ** 2 + 20 ** 2 + 50 ** 2);
  // 변을 맞댄 두 겹 (석고보드): 나눈 자리가 달라 선이 지워지지 않아도 둘 다 채운다
  expect(area(fillLoops([sq(0, 0, 100), [[0, 100], [40, 100], [100, 100], [100, 200], [0, 200]]]))).toBeCloseTo(20000);
  // 구멍이 바깥 윤곽의 모서리에 닿아도
  expect(area(fillLoops([sq(0, 0, 100), [[100, 100], [60, 90], [90, 60]]]))).toBeCloseTo(100 ** 2 - 750);
});
