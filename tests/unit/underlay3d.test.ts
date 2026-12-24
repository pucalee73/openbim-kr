// 3D 링크: 라이노·IFC·STEP, 메시에서 모서리 되살리기
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OcctKernel } from 'occt-wasm';
import * as THREE from 'three';
import { expect, it } from 'vitest';
import { parseIfc } from '../../src/underlay/ifc';
import { meshEdges } from '../../src/underlay/meshEdges';
import { parse3dm } from '../../src/underlay/rhino';
import { parseStep } from '../../src/underlay/step';
import type { UnderlayGeometry } from '../../src/underlay/types';
import { rhinoModel, rhinoWasm } from '../fixtures/rhinoModel';

const file = (n: string) => new Uint8Array(readFileSync(resolve('tests/fixtures/links3d', n)));
const list = (g: UnderlayGeometry) => Array.from(g.arc, (a, i) => ({ arc: a === 1, layer: g.layers[g.edgeLayer[i]!]!.name, group: g.edgeGroup[i]!, p: [...g.edges.slice(i * 9, i * 9 + (a ? 9 : 6))].map((v) => Math.round(v * 1000) / 1000 || 0) }));

it('메시 모서리: 상자 = 12, 원기둥 = 위아래 원(반원 둘씩), 팔각기둥은 그대로, 반원 벽 = 원호 + 직선', () => {
  const run = (geo: THREE.BufferGeometry) => {
    const g = geo.index ? geo : geo.clone();
    const n = g.getAttribute('position').count;
    return meshEdges(g.getAttribute('position').array, g.index?.array ?? Array.from({ length: n }, (_, i) => i), 0.01);
  };
  expect(run(new THREE.BoxGeometry(1000, 500, 300, 3, 2, 1)).map((e) => e.pts.length)).toEqual(Array(12).fill(2));
  const cyl = run(new THREE.CylinderGeometry(300, 300, 3000, 32));
  expect(cyl.map((e) => e.pts.length)).toEqual([3, 3, 3, 3]);
  expect(new Set(cyl.map((e) => e.group)).size).toBe(2);
  expect(run(new THREE.CylinderGeometry(300, 300, 3000, 8)).every((e) => e.pts.length === 2)).toBe(true);
  const s = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(4000, 0)]);
  s.absarc(4000, 1000, 1000, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(0, 2000);
  const wall = run(new THREE.ExtrudeGeometry(s, { depth: 3000, bevelEnabled: false, curveSegments: 24 }));
  const arcs = wall.filter((e) => e.pts.length === 3);
  expect(arcs).toHaveLength(2);
  for (const a of arcs) expect(Math.hypot(a.pts[1]![0] - 4000, a.pts[1]![1] - 1000)).toBeCloseTo(1000, 1);
  expect(wall).toHaveLength(2 + 6 + 2); // 위아래 원호, 직선 셋씩, 세로 모서리 둘
});

it('라이노 3DM: 단위 m, 꺼진 층, 폴리선은 변마다, 원은 묶은 원호, 자유 곡선은 한 묶음, 블록', async () => {
  const g = await parse3dm(await rhinoModel(), rhinoWasm());
  expect(g.unitMm).toBe(1000);
  expect(g.layers.filter((l) => l.off).map((l) => l.name)).toEqual(['숨은 층']);
  const e = list(g).filter((x) => x.layer === '벽체');
  expect(e.slice(0, 4).map((x) => x.p)).toEqual([[0, 0, 0, 4, 0, 0], [4, 0, 0, 4, 3, 0], [4, 3, 0, 0, 3, 0], [0, 3, 0, 0, 0, 0]]);
  expect(e.slice(4, 6).map((x) => [x.arc, x.p])).toEqual([[true, [2.5, 1.5, 0, 1.5, 1.5, 0, 2, 2, 0]], [true, [1.5, 1.5, 0, 2.5, 1.5, 0, 2, 1, 0]]]);
  const free = e.filter((x) => x.group === e[6]!.group);
  expect(free.length).toBeGreaterThan(20);
  expect(free.at(-1)!.p.slice(3)).toEqual([8, 0, 0]);
  // 원기둥: 위아래 원 = 원호 넷, 이음매 없음. 메시 없이 저장한 것은 알린다
  const high = e.filter((x) => x.p[2] === 2.8);
  expect(high.map((x) => x.arc)).toEqual([true, true]);
  expect(g.skipped).toEqual({ '면 메시 없음': 1 });
  expect(e.filter((x) => x.p[1] === 4 && x.p[4] === 4).map((x) => x.p)).toEqual([[1, 4, 0, 1.4, 4, 0], [2, 4, 0, 2.4, 4, 0]]);
  expect(g.solid).toBe(true);
  await expect(parse3dm(new Uint8Array(500), rhinoWasm())).rejects.toThrow();
}, 60_000);

it('IFC: Z가 위인 mm, 클래스별 도면층, 원기둥의 원', async () => {
  const wasm = resolve('node_modules/web-ifc/web-ifc-node.wasm');
  const g = await parseIfc(file('sample.ifc'), wasm);
  expect(g.layers.map((l) => l.name)).toEqual(['일반 모델 (IfcBuildingElementProxy)']);
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 2; i < g.tris.length; i += 3) (lo = Math.min(lo, g.tris[i]!)), (hi = Math.max(hi, g.tris[i]!));
  expect([lo, hi]).toEqual([0, expect.closeTo(5750, 1)]);
  expect(list(g).filter((e) => e.arc).length).toBeGreaterThanOrEqual(8);
  await expect(parseIfc(new TextEncoder().encode('nope'), wasm)).rejects.toThrow();
}, 60_000);

it('STEP: 정확한 직선과 원', async () => {
  const k = await OcctKernel.init();
  const g = parseStep(k, file('box-cylinder.step'));
  const e = list(g);
  const top = e.filter((x) => x.p[2] === 900 && x.p[5] === 900);
  expect(top.map((x) => x.arc)).toEqual([true, true]);
  for (const x of top) expect(Math.hypot(x.p[6]!, x.p[7]!)).toBeCloseTo(200, 3);
  expect(e.some((x) => !x.arc && x.p.join() === '1000,0,0,1000,2000,0')).toBe(true);
  expect(g.triLayer.length).toBeGreaterThan(20);
  expect(() => parseStep(k, new TextEncoder().encode('nope'))).toThrow();
}, 60_000);
