import { describe, expect, it } from 'vitest';
import { SkpFile } from 'openskp';
import { LineSet, type Drawing } from '../../src/io/drawing';
import { DWG_FORMATS, layerName, nearestWeight, writeDwg } from '../../src/io/dwg';
import { facets, writeSkp } from '../../src/io/skp';
import { parseDwg } from '../../src/underlay/dwg';
import { parseDxf } from '../../src/underlay/dxf';

const WASM = new URL('../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm', import.meta.url).pathname;

describe('도면의 선 정리', () => {
  it('먼저 넣은 선과 겹친 부분은 버리고, 이어진 선은 하나로', () => {
    const s = new LineSet();
    s.add('굵게', [0, 0, 1000, 0]);
    s.add('가늘게', [500, 0, 3000, 0]);
    s.add('가늘게', [3000, 0, 3000, 0.05]);
    s.add('가늘게', [3000, 0, 3000, 500]);
    expect(s.entities()).toEqual([
      { t: 'poly', layer: '굵게', pts: [[0, 0, 0], [1000, 0, 0]], closed: false },
      { t: 'poly', layer: '가늘게', pts: [[1000, 0, 0], [3000, 0, 0], [3000, 500, 0]], closed: false },
    ]);
  });
  it('잘게 나뉜 원과 호를 되살린다', () => {
    const s = new LineSet();
    const at = (i: number, r: number) => [r * Math.cos((i * Math.PI) / 24), r * Math.sin((i * Math.PI) / 24)] as const;
    for (let i = 0; i < 48; i++) s.add('원', [...at(i, 200), ...at(i + 1, 200)]);
    for (let i = 0; i < 12; i++) s.add('호', [...at(i, 900), ...at(i + 1, 900)]);
    const [circle, arc] = s.entities();
    expect(circle).toMatchObject({ t: 'circle' });
    expect((circle as any).r).toBeCloseTo(200, 1);
    expect(arc).toMatchObject({ t: 'poly', closed: false });
    expect(Math.abs((arc as any).pts[0][2])).toBeCloseTo(Math.tan(Math.PI / 8), 3);
  });
});

describe('DWG·DXF 쓰기', () => {
  const d: Drawing = {
    layers: [{ name: '절단-콘크리트', weight: 0.25 }, { name: '레벨', weight: 0.09, dash: 'center' }],
    entities: [
      { t: 'poly', layer: '절단-콘크리트', pts: [[0, 0, 0], [6000, 0, 0], [6000, 4000, 0], [0, 4000, 0]], closed: true },
      { t: 'poly', layer: '레벨', pts: [[-1000, 0, 0], [7000, 0, 0]], closed: false },
      { t: 'poly', layer: '레벨', pts: [[0, 0, 0.5], [1000, 0, 0]], closed: false },
      { t: 'circle', layer: '레벨', c: [3000, 2000], r: 250 },
      { t: 'fill', layer: '레벨', pts: [[0, 0], [100, 0], [0, 100]] },
      { t: 'text', layer: '레벨', at: [3000, 100], size: 180, angle: 90, align: 'center', text: '거실 3,600' },
    ],
  };
  // LibreDWG는 우리가 쓰는 쓰기 라이브러리와 따로 만들어진 읽기다
  it.each(DWG_FORMATS)('%s: 따로 만든 읽기로 다시 읽어 그대로', async (f) => {
    const bytes = await writeDwg(d, f);
    const got = f.startsWith('dxf') ? parseDxf(bytes) : await parseDwg(bytes, false, WASM);
    expect(got.units).toBe(4);
    expect([...got.layers.keys()]).toEqual(expect.arrayContaining(['절단-콘크리트', '레벨']));
    expect(got.ents.map((e) => [e.t, e.layer])).toEqual([['poly', '절단-콘크리트'], ['poly', '레벨'], ['poly', '레벨'], ['arc', '레벨'], ['face', '레벨'], ['text', '레벨']]);
    const [rect, , arc, circle, , text] = got.ents as any[];
    expect(rect.closed).toBe(true);
    expect(rect.pts.map((p: number[]) => p.slice(0, 2))).toEqual([[0, 0], [6000, 0], [6000, 4000], [0, 4000]]);
    expect(arc.pts[0][3]).toBeCloseTo(0.5);
    expect(circle.r).toBe(250);
    expect(text.lines).toEqual(['거실 3,600']);
    expect(text.rot).toBeCloseTo(Math.PI / 2);
    expect(text.ax).toBe(0.5);
  });
  it('도면층 이름과 선 굵기를 오토캐드가 받는 것으로', () => {
    expect(layerName('절단-타일/석재 <A>')).toBe('절단-타일 석재 A');
    expect([0.1, 0.15, 0.25].map(nearestWeight)).toEqual([9, 15, 25]);
  });
});

/** 직육면체 [최소, 최대]들의 삼각형 */
function boxes(...list: (readonly [readonly number[], readonly number[]])[]) {
  const pos: number[] = [];
  const index: number[] = [];
  for (const [[x0, y0, z0], [x1, y1, z1]] of list as [number[], number[]][]) {
    const b = pos.length / 3;
    pos.push(x0!, y0!, z0!, x1!, y0!, z0!, x1!, y1!, z0!, x0!, y1!, z0!, x0!, y0!, z1!, x1!, y0!, z1!, x1!, y1!, z1!, x0!, y1!, z1!);
    index.push(...[0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7].map((i) => b + i));
  }
  return { pos, index, start: 0, count: index.length };
}

describe('SKP 쓰기', () => {
  it('삼각형을 한 평면의 면으로 합친다', () => {
    const f = facets(boxes([[0, 0, 0], [1000, 200, 3000]]));
    expect(f).toHaveLength(6);
    expect(f.every((x) => x.outer.length === 4 && !x.curved)).toBe(true);
  });
  it('조각난 벽도 창 자리를 구멍으로 남긴 한 면이 된다', () => {
    // 가운데가 빈 네모: 위아래 조각은 전체 폭, 양옆은 그 사이 (꼭짓점이 이웃 변의 중간에 닿는다)
    const f = facets(boxes([[0, 0, 0], [3000, 200, 1000]], [[0, 0, 2000], [3000, 200, 3000]], [[0, 0, 1000], [1000, 200, 2000]], [[2000, 0, 1000], [3000, 200, 2000]]));
    const front = f.filter((x) => x.outer.every((p) => p[1] === 0));
    expect(front).toHaveLength(1);
    expect(front[0]!.outer).toHaveLength(4);
    expect(front[0]!.holes).toHaveLength(1);
  });
  it('파일을 다시 읽으면 크기, 재료, 태그가 그대로', async () => {
    const material = { key: 'c', name: '콘크리트', color: '#b9b8b3', opacity: 1 };
    const { bytes, faces } = await writeSkp([{ name: '벽', tag: '벽', z: 500, parts: [{ ...boxes([[0, 0, 0], [1000, 200, 3000]]), material, tag: '구조' }, { ...boxes([[0, 200, 0], [1000, 250, 3000]]), material: { key: 'g', name: '유리', color: '#cfe4ee', opacity: 0.3 }, tag: '내부마감' }] }]);
    expect(faces).toBe(12);
    const file = new SkpFile(bytes);
    const m = file.parse();
    expect(m.layers.map((l) => l.name)).toEqual(expect.arrayContaining(['벽', '구조', '내부마감']));
    const s = file.buildScene({ frontSideOnly: true });
    let vol = 0;
    const z: number[] = [];
    const { worldPositions } = await import('openskp');
    for (const g of s.surfacePrimitives ?? s.glbPrimitives) {
      const p = worldPositions(g);
      for (let i = 1; i < p.length; i += 3) z.push(p[i]!);
      for (let i = 0; i + 2 < g.indices.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => g.indices[i + k]! * 3) as [number, number, number];
        vol += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6;
      }
    }
    expect(vol).toBeCloseTo(1 * 0.25 * 3, 5);
    expect([Math.min(...z), Math.max(...z)].map((x) => Math.round(x * 1000))).toEqual([500, 3500]);
  });
});
