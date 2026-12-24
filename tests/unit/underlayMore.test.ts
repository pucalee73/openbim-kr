// 링크 3단계: PDF 벡터, 메시 파일, 스케치업
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { create, createVff } from 'openskp';
import { expect, it, vi } from 'vitest';
import { parseMesh } from '../../src/underlay/mesh';
import { parsePdf } from '../../src/underlay/pdf';
import { parseSkpFile } from '../../src/underlay/skp';
import type { UnderlayGeometry } from '../../src/underlay/types';

const file = (n: string) => new Uint8Array(readFileSync(resolve('tests/fixtures', n)));
const text = (s: string) => new TextEncoder().encode(s);
const list = (g: UnderlayGeometry, k = 1) => Array.from(g.arc, (a, i) => ({ arc: a === 1, color: g.edgeColor[i]!, layer: g.layers[g.edgeLayer[i]!]!.name, group: g.edgeGroup[i]!, p: [...g.edges.slice(i * 9, i * 9 + (a ? 9 : 6))].map((v) => Math.round(v * k) || 0) }));

it('PDF: 1:100으로 환산한 직선·원·원호, 칠한 벽, 한글, 쪽', async () => {
  const g = await parsePdf(file('plan.pdf'));
  expect(g.pages).toBe(2);
  const e = list(g, (25.4 / 72) * 100); // 1:100 mm
  const at = (x: number, y: number) => [5000 + x, 5000 + y, 0];
  const has = (a: number[], b: number[]) => e.some((x) => !x.arc && [[...a, ...b], [...b, ...a]].some((q) => q.every((v, i) => Math.abs(v - x.p[i]!) <= 1)));
  for (const [a, b] of [[at(0, 0), at(6000, 0)], [at(6000, 0), at(6000, 4000)], [at(6000, 4000), at(0, 4000)], [at(0, 4000), at(0, 0)], [at(8000, 0), at(12000, 0)], [at(12000, 2000), at(8000, 2000)]] as const) expect(has(a, b), `${a} ${b}`).toBe(true);
  // 원: 베지어 넷 → 원호 넷, 한 묶음
  const circle = e.filter((x) => x.arc && x.group >= 0);
  expect(circle).toHaveLength(4);
  for (const x of circle) expect(Math.abs(Math.hypot(x.p[6]! - 8000, x.p[7]! - 7000) - 500)).toBeLessThan(2);
  // 오른쪽 반원
  const arcs = e.filter((x) => x.arc && x.group < 0);
  expect(arcs.length).toBeGreaterThanOrEqual(1);
  for (const x of arcs) expect(Math.abs(Math.hypot(x.p[6]! - 17000, x.p[7]! - 6000) - 1000)).toBeLessThan(2);
  expect(e.filter((x) => x.color === 0xff0000)).toHaveLength(4);
  expect(has(at(0, 6000), at(4000, 6000))).toBe(true); // 칠한 벽의 테두리
  expect(g.triLayer.length).toBe(2);
  const two = await parsePdf(file('plan.pdf'), 2);
  expect(list(two, (25.4 / 72) * 100).map((x) => x.p)).toEqual([[1000, 1000, 0, 11000, 1000, 0]]);
  await expect(parsePdf(text('nope'))).rejects.toThrow();
}, 60_000);

// 로더가 진행 상황을 알릴 때 쓰는 것 (브라우저에는 있다)
vi.stubGlobal('ProgressEvent', class extends Event {});

it('OBJ·STL·glTF: 상자의 모서리 12개, 단위와 위 방향', async () => {
  const v = [[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0], [0, 0, 1], [2, 0, 1], [2, 3, 1], [0, 3, 1]];
  const f = [[1, 4, 3, 2], [5, 6, 7, 8], [1, 2, 6, 5], [2, 3, 7, 6], [3, 4, 8, 7], [4, 1, 5, 8]];
  const obj = await parseMesh(text(['o box', ...v.map((p) => `v ${p.join(' ')}`), ...f.map((q) => `f ${q.join(' ')}`)].join('\n')), 'a.obj');
  expect([obj.arc.length, obj.triLayer.length, obj.unitMm, obj.yUp]).toEqual([12, 12, null, undefined]);
  const tri = f.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]);
  const stl = await parseMesh(text(`solid x\n${tri.map((q) => `facet normal 0 0 0\nouter loop\n${q.map((i) => `vertex ${v[i! - 1]!.join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid x`), 'a.STL');
  expect([stl.arc.length, stl.triLayer.length]).toEqual([12, 12]);
  const pos = new Float32Array(v.flat());
  const idx = new Uint16Array(tri.flat().map((i) => i! - 1));
  const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(idx.buffer)]);
  const gltf = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, translation: [10, 0, 0] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], buffers: [{ byteLength: bin.length, uri: `data:application/octet-stream;base64,${bin.toString('base64')}` }], bufferViews: [{ buffer: 0, byteLength: pos.byteLength }, { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength }], accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [0, 0, 0], max: [2, 3, 1] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }] };
  const g = await parseMesh(text(JSON.stringify(gltf)), 'a.gltf');
  expect([g.arc.length, g.unitMm, g.yUp, Math.min(...Array.from(g.arc, (_, i) => g.edges[i * 9]!))]).toEqual([12, 1000, true, 10]);
  await expect(parseMesh(text('{'), 'a.gltf')).rejects.toThrow();
});

it('스케치업: 옛 형식·새 형식, 구성요소, 숨긴 태그 (인치 → mm)', async () => {
  const box = (d: { addFace(p: [number, number, number][], o?: object): unknown }, x: number, y: number, z: number) => {
    const P = (i: number, j: number, k: number): [number, number, number] => [i * x, j * y, k * z];
    for (const q of [[P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)], [P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)], [P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)], [P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)], [P(1, 1, 0), P(0, 1, 0), P(0, 1, 1), P(1, 1, 1)], [P(0, 1, 0), P(0, 0, 0), P(0, 0, 1), P(0, 1, 1)]]) d.addFace(q);
  };
  for (const make of [create, createVff as unknown as typeof create]) {
    const m = make();
    const c = m.addComponentDefinition('상자', (d) => box(d, 10, 20, 30));
    m.addInstance(c, { translation: [100, 0, 0] });
    const g = await parseSkpFile(m.toBytes());
    const e = list(g);
    expect(e).toHaveLength(12);
    const xs = e.flatMap((x) => [x.p[0]!, x.p[3]!]);
    const zs = e.flatMap((x) => [x.p[2]!, x.p[5]!]);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]).toEqual([2540, 2794, 0, 762]);
    expect(g.solid && g.unitMm).toBe(1);
  }
  await expect(parseSkpFile(text('nope'))).rejects.toThrow();
}, 60_000);
