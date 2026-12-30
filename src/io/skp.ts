// 보이는 요소들 → 스케치업 SKP. 쓰기는 공개 라이브러리 openskp(MIT). 요소마다 그룹(태그 = 벽·바닥 같은 종류), 그 안에 재료마다 그룹(태그 = 요소 구분).
// 삼각형을 그대로 넣지 않고 한 평면의 면으로 합친다: 스케치업에서 밀고 당길 수 있게.

export interface SkpPart {
  readonly pos: ArrayLike<number>;
  readonly index: ArrayLike<number> | null;
  readonly start: number;
  readonly count: number;
  readonly material: SkpMaterial | null;
  /** 요소 구분 (구조, 내부마감 …) */
  readonly tag: string;
}
export interface SkpMaterial {
  readonly key: string;
  readonly name: string;
  /** #rrggbb */
  readonly color: string;
  /** 0 ~ 1 */
  readonly opacity: number;
}
export interface SkpItem {
  readonly name: string;
  readonly tag: string;
  readonly z: number;
  readonly parts: readonly SkpPart[];
}
type V3 = readonly [number, number, number];

export interface Facet {
  readonly outer: readonly V3[];
  readonly holes: readonly (readonly V3[])[];
  /** 곡면의 조각: 이웃과 부드럽게 이어진다 */
  readonly curved: boolean;
}

const WELD = 0.02;
const FLAT = 0.05;
const SMOOTH = Math.cos((22 * Math.PI) / 180);
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(...a);

/** 닫힌 솔리드의 삼각형들 → 평면마다 합친 면들 */
export function facets(part: Pick<SkpPart, 'pos' | 'index' | 'start' | 'count'>, z = 0): Facet[] {
  const P: V3[] = [];
  const ids = new Map<string, number>();
  const vertex = (i: number): number => {
    const j = (part.index ? part.index[i]! : i) * 3;
    const p: V3 = [part.pos[j]!, part.pos[j + 1]!, part.pos[j + 2]! + z];
    const c = p.map((x) => Math.round(x / WELD));
    // 반올림이 갈리는 경계에서도 같은 점으로
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {
      const n = ids.get(`${c[0]! + a},${c[1]! + b},${c[2]! + d}`);
      if (n !== undefined && len(sub(P[n]!, p)) <= WELD) return n;
    }
    ids.set(c.join(), P.length);
    return P.push(p) - 1;
  };
  interface Plane {
    readonly n: V3;
    readonly d: number;
    readonly tris: (readonly [number, number, number])[];
  }
  const planes = new Map<string, Plane[]>();
  const all: Plane[] = [];
  for (let i = part.start; i + 2 < part.start + part.count; i += 3) {
    const t = [vertex(i), vertex(i + 1), vertex(i + 2)] as const;
    if (t[0] === t[1] || t[1] === t[2] || t[2] === t[0]) continue;
    const w = cross(sub(P[t[1]]!, P[t[0]]!), sub(P[t[2]]!, P[t[0]]!));
    const L = len(w);
    if (!(L > 1e-3)) continue;
    const n: V3 = [w[0] / L, w[1] / L, w[2] / L];
    const k = n.map((x) => Math.round(x * 20)).join();
    let list = planes.get(k);
    if (!list) planes.set(k, (list = []));
    let pl = list.find((q) => dot(q.n, n) > 1 - 1e-6 && t.every((v) => Math.abs(dot(q.n, P[v]!) - q.d) < FLAT));
    if (!pl) {
      list.push((pl = { n, d: dot(n, P[t[0]]!), tris: [] }));
      all.push(pl);
    }
    pl.tris.push(t);
  }
  // 변마다 만나는 평면들: 조금만 꺾였으면 곡면의 조각
  const meet = new Map<string, Plane[]>();
  const both = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const pl of all) for (const [a, b, c] of pl.tris) for (const k of [both(a, b), both(b, c), both(c, a)]) {
    const l = meet.get(k);
    if (!l) meet.set(k, [pl]);
    else if (!l.includes(pl)) l.push(pl);
  }
  const curved = new Set<Plane>();
  for (const l of meet.values()) if (l.length === 2 && dot(l[0]!.n, l[1]!.n) > SMOOTH) l.forEach((x) => curved.add(x));
  return all.flatMap((pl) => merge(pl.tris, pl.n, P).map((f) => ({ ...f, curved: curved.has(pl) })));
}

/** 한 평면의 삼각형들 → 바깥 둘레와 구멍. 둘레를 잇지 못하면 삼각형 그대로 */
function merge(tris: readonly (readonly [number, number, number])[], n: V3, P: readonly V3[]): Omit<Facet, 'curved'>[] {
  const plain = () => tris.map((t) => ({ outer: t.map((v) => P[v]!), holes: [] }));
  if (tris.length === 1) return plain();
  // 짝이 맞는(반대로 지나는) 변은 안쪽 선
  const edges = new Map<string, number>();
  const put = (a: number, b: number) => {
    const back = edges.get(`${b},${a}`);
    if (back) back === 1 ? edges.delete(`${b},${a}`) : edges.set(`${b},${a}`, back - 1);
    else edges.set(`${a},${b}`, (edges.get(`${a},${b}`) ?? 0) + 1);
  };
  for (const [a, b, c] of tris) put(a, b), put(b, c), put(c, a);
  // 다른 조각의 꼭짓점이 변의 중간에 닿은 자리는 거기서 나누어 다시 짝을 맞춘다
  const ends = [...new Set([...edges.keys()].flatMap((k) => k.split(',').map(Number)))];
  for (const [k, m] of [...edges]) {
    const [a, b] = k.split(',').map(Number) as [number, number];
    const [p, d] = [P[a]!, sub(P[b]!, P[a]!)];
    const L = len(d);
    const mid = ends.map((v) => [v, dot(sub(P[v]!, p), d) / L] as const).filter(([v, s]) => v !== a && v !== b && s > WELD && s < L - WELD && len(cross(sub(P[v]!, p), d)) / L < WELD).sort((x, y) => x[1] - y[1]);
    if (!mid.length || !edges.has(k)) continue;
    edges.delete(k);
    const path = [a, ...mid.map(([v]) => v), b];
    for (let r = 0; r < m; r++) for (let i = 0; i + 1 < path.length; i++) put(path[i]!, path[i + 1]!);
  }
  const next = new Map<number, number[]>();
  for (const [k, m] of edges) {
    if (m > 1) return plain();
    const [a, b] = k.split(',').map(Number) as [number, number];
    next.set(a, [...(next.get(a) ?? []), b]);
  }
  const loops: number[][] = [];
  while (next.size) {
    const from = next.keys().next().value!;
    const loop = [from];
    for (;;) {
      const at = loop.at(-1)!;
      const to = next.get(at);
      if (!to?.length) return plain();
      // 갈림길에서는 가장 오른쪽으로 꺾어, 한 점에서 닿은 두 면을 따로 돈다
      let i = 0;
      if (to.length > 1 && loop.length > 1) {
        const d = sub(P[at]!, P[loop.at(-2)!]!);
        const turn = (v: number) => {
          const e = sub(P[v]!, P[at]!);
          return Math.atan2(dot(cross(d, e), n), dot(d, e));
        };
        to.forEach((v, j) => turn(v) > turn(to[i]!) && (i = j));
      }
      const v = to.splice(i, 1)[0]!;
      if (!to.length) next.delete(at);
      if (v === from) break;
      loop.push(v);
    }
    loops.push(loop);
  }
  // 곧은 변 가운데의 점은 뺀다
  const clean = loops
    .map((l) => l.map((v) => P[v]!))
    .map((l) => {
      let out = [...l];
      for (let i = 0; i < out.length && out.length > 3; ) {
        const [a, b, c] = [out.at(i - 1)!, out[i]!, out[(i + 1) % out.length]!];
        const d = sub(c, a);
        if (dot(sub(b, a), sub(c, b)) > 0 && len(cross(sub(b, a), d)) / (len(d) || 1) < 1e-3) out = out.filter((_, j) => j !== i);
        else i++;
      }
      return out;
    });
  const area = (l: readonly V3[]) => l.reduce((s, p, i) => s + dot(n, cross(p, l[(i + 1) % l.length]!)), 0) / 2;
  const outers = clean.filter((l) => area(l) > 0).map((outer) => ({ outer, holes: [] as V3[][] }));
  for (const h of clean.filter((l) => area(l) < 0)) {
    const home = outers.filter((o) => within(h[0]!, o.outer, n)).sort((a, b) => area(a.outer) - area(b.outer))[0];
    if (!home) return plain();
    home.holes.push(h);
  }
  return outers.length ? outers : plain();
}

function within(p: V3, loop: readonly V3[], n: V3): boolean {
  const k = [0, 1, 2].sort((a, b) => Math.abs(n[b]!) - Math.abs(n[a]!))[0]!;
  const [x, y] = [(k + 1) % 3, (k + 2) % 3];
  let odd = false;
  loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length]!;
    if (a[y]! > p[y]! !== b[y]! > p[y]! && p[x]! < a[x]! + ((p[y]! - a[y]!) / (b[y]! - a[y]!)) * (b[x]! - a[x]!)) odd = !odd;
  });
  return odd;
}

/** 스케치업 2017부터 열리는 파일. 처음 쓸 때만 라이브러리를 내려받는다 */
export async function writeSkp(items: readonly SkpItem[]): Promise<{ readonly bytes: Uint8Array; readonly faces: number }> {
  const { create } = await import('openskp');
  const b = create();
  const materials = new Map<string, number>();
  const names = new Set<string>();
  for (const m of items.flatMap((i) => i.parts.flatMap((p) => p.material ?? []))) {
    if (materials.has(m.key)) continue;
    let name = m.name;
    for (let i = 2; names.has(name); i++) name = `${m.name} (${i})`;
    names.add(name);
    const c = [1, 3, 5].map((i) => parseInt(m.color.slice(i, i + 2), 16));
    materials.set(m.key, m.opacity < 1 ? b.addMaterial(name, [...c, Math.round(m.opacity * 255)], m.opacity) : b.addMaterial(name, c));
  }
  const tags = new Map<string, number>();
  for (const tag of items.flatMap((i) => [i.tag, ...i.parts.map((p) => p.tag)])) if (!tags.has(tag)) tags.set(tag, b.addLayer(tag));
  type Def = Parameters<Parameters<typeof b.addComponentDefinition>[1]>[0];
  let faces = 0;
  const inch = (p: V3): [number, number, number] => [p[0] / 25.4, p[1] / 25.4, p[2] / 25.4];
  const fill = (def: Def, list: readonly Facet[], material: SkpMaterial | null) => {
    const m = material ? materials.get(material.key) : undefined;
    const paint = m === undefined ? {} : { material: m, backMaterial: m };
    // 평평한 면을 먼저: 둘레의 모서리는 뚜렷하게 남고, 곡면 조각 사이만 부드러워진다
    for (const f of [...list].sort((x, y) => Number(x.curved) - Number(y.curved))) {
      const soft = f.curved ? { softEdges: true, smoothEdges: true } : {};
      def.addFace(f.outer.map(inch), { ...paint, ...soft, ...(f.holes.length ? { holes: f.holes.map((h) => h.map(inch)) } : { autoTriangulate: true }) });
      faces++;
    }
  };
  const jobs = items.map((it) => ({ it, parts: it.parts.map((p) => ({ p, list: facets(p, it.z) })).filter((x) => x.list.length) })).filter((x) => x.parts.length);
  // 정의를 모두 만든 뒤에 놓는다 (라이브러리의 순서 규칙)
  const place = jobs.map(({ it, parts }) => {
    const inner = parts.map(({ p, list }) => [p, b.addComponentDefinition(p.material?.name ?? it.name, (d) => fill(d, list, p.material), { isGroup: true })] as const);
    return [it, b.addComponentDefinition(it.name, (d) => inner.forEach(([p, x]) => d.addGroupInstance(x, { name: p.material?.name ?? it.name, layer: tags.get(p.tag)! })), { isGroup: true })] as const;
  });
  for (const [it, def] of place) b.addGroupInstance(def, { name: it.name, layer: tags.get(it.tag)! });
  return { bytes: b.toBytes(), faces };
}
