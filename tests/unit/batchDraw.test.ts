// 묶어 그리기: 요소가 늘어도 묶음 수만큼만 그리고, 바뀐 묶음만 다시 만든다
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BatchDraw } from '../../src/ui/batchDraw';

const box = (x: number, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(100, 100, 100).translate(x, 0, 0));
  m.position.z = z;
  m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry)));
  return m;
};
const tris = (d: BatchDraw) => d.faceMeshes().reduce((n, m) => n + (m.visible ? m.geometry.getIndex()!.count / 3 : 0), 0);
const positions = (d: BatchDraw) => d.faceMeshes().map((m) => m.geometry.getAttribute('position'));

describe('묶어 그리기', () => {
  it('450개 → 묶음 셋, 숨김·지움·다시 넣기, 바뀐 묶음만 새로', () => {
    const d = new BatchDraw(new THREE.Scene());
    const all = Array.from({ length: 450 }, (_, i) => box(i * 200));
    all.forEach((m, i) => d.set(`e${i}`, m, false));
    d.flush();
    expect(d.faceMeshes()).toHaveLength(3);
    expect(tris(d)).toBe(450 * 12);

    const before = positions(d);
    all[250]!.visible = false;
    d.touch('e250');
    d.flush();
    expect(tris(d)).toBe(449 * 12);
    expect(positions(d).map((p, i) => p === before[i])).toEqual([true, false, true]);

    // 지운 자리는 다음 요소가 쓴다. 묶음과 geometry는 그대로 (잘린 면 채움이 가리키고 있다)
    const geos = d.faceMeshes().map((m) => m.geometry);
    d.remove('e3');
    d.set('new', box(0), false);
    d.flush();
    expect(d.faceMeshes().map((m) => m.geometry)).toEqual(geos);
    expect(tris(d)).toBe(449 * 12);

    for (let i = 0; i < 450; i++) d.remove(`e${i}`);
    d.remove('new');
    d.flush();
    expect(tris(d)).toBe(0);
  });

  it('투명한 재료의 삼각형만 따로, 투명도가 바뀌면 다시 나눈다', () => {
    let t = 70;
    const d = new BatchDraw(new THREE.Scene(), false, (m) => ({ transparency: m === '유리' ? t : 0 }));
    const m = box(0);
    m.geometry.userData.cuts = [{ material: '틀', start: 0, count: 24 }, { material: '유리', start: 24, count: 12 }];
    d.set('a', m, false);
    d.set('b', box(500), false);
    const count = () => d.faceMeshes().map((x) => x.geometry.getIndex()!.count);
    expect(count()).toEqual([24 + 36, 12]);
    // 잘린 면을 그 색과 투명도로 칠할 수 있게
    expect(d.faceMeshes().map((x) => x.userData.glass?.opacity)).toEqual([undefined, expect.closeTo(0.3, 6)]);
    const color = (d.group.children.find((x) => (x as THREE.Mesh).geometry.getAttribute('color')?.itemSize === 4) as THREE.Mesh).geometry;
    expect(color.getAttribute('color').getW(color.getIndex()!.getX(0))).toBeCloseTo(0.3, 3);
    t = 0;
    d.refresh();
    expect(count()).toEqual([72]);
  });

  it('메시의 Z 위치와 고른 색이 정점에 들어간다', () => {
    const d = new BatchDraw(new THREE.Scene());
    d.set('a', box(0, 3000), false);
    d.set('b', box(500), false);
    d.flush();
    const g = d.faceMeshes()[0]!.geometry;
    g.computeBoundingBox();
    expect([g.boundingBox!.min.z, g.boundingBox!.max.z]).toEqual([-50, 3050]);
    const color = (i: number) => new THREE.Color().fromBufferAttribute(g.getAttribute('color') as THREE.BufferAttribute, i).getHex();
    expect([color(0), color(24)]).toEqual([0xd6d6d6, 0xd6d6d6]);
    d.setSelected('b', true);
    d.flush();
    expect([color(0), color(24)]).toEqual([0xd6d6d6, 0xa9c8f5]);
  });
});
