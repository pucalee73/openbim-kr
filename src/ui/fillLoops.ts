import { ShapeUtils, Vector2 } from 'three';

/** 윤곽들의 안쪽을 삼각형으로 (짝홀: 안에 든 윤곽은 구멍, 그 안은 다시 채움). 세 점씩 */
export function fillLoops(loops: readonly (readonly (readonly [number, number])[])[]): (readonly [number, number])[] {
  const P = loops.map((l) => l.map(([x, y]) => new Vector2(x, y)));
  const inside = (p: Vector2, l: readonly Vector2[]) => {
    let c = false;
    for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i]!.y > p.y !== l[j]!.y > p.y && p.x < ((l[j]!.x - l[i]!.x) * (p.y - l[i]!.y)) / (l[j]!.y - l[i]!.y) + l[i]!.x) c = !c;
    return c;
  };
  // 변을 맞댄 윤곽이 있어, 꼭짓점이나 변이 아니라 도형 안쪽의 점(가장 큰 삼각형의 가운데)으로 안팎을 본다
  const mid = P.map((l) => {
    let [best, at] = [-1, l[0]!];
    for (const t of ShapeUtils.triangulateShape(l, [])) {
      const [a, b, c] = t.map((n) => l[n]!) as [Vector2, Vector2, Vector2];
      const size = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
      if (size > best) [best, at] = [size, a.clone().add(b).add(c).divideScalar(3)];
    }
    return at;
  });
  const size = P.map((l) => Math.abs(ShapeUtils.area(l))); // 바깥 윤곽의 안쪽 점은 구멍 안에 있을 수도 있어, 큰 것만 작은 것을 감싼다고 본다
  const around = P.map((_, i) => P.flatMap((l, k) => (size[k]! > size[i]! && inside(mid[i]!, l) ? [k] : [])));
  return P.flatMap((outer, i) => {
    if (around[i]!.length % 2) return [];
    const holes = P.filter((_, k) => around[k]!.length === around[i]!.length + 1 && around[k]!.includes(i));
    const all = [outer, ...holes].flat();
    return ShapeUtils.triangulateShape(outer, holes).flatMap((t) => t.map((n) => [all[n]!.x, all[n]!.y] as const));
  });
}
