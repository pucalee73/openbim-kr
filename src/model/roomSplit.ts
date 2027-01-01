// 열린 방을 어디서 나눌지의 후보 (결정사항 2027-01-01 (5)·(6)). 규칙으로 찾은 것을 보여 줄 뿐, 고르기 전에는 저장하지 않는다.
// 실을 나누는 첫째 까닭은 실내재료마감상세도다: 바닥이나 벽의 재료가 달라지는 곳을 먼저, 그다음 벽의 모양에서 나온 곳.
import { boxOf } from '../geometry/prism';
import { regionArea, regionOf, subtract, type Region } from '../geometry/clip';
import { isCeiling, isFloor } from './floor';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { along, crossOf, dotOf, gap, inRegion, ringsOf, sub, unitOf, type Rooms, type Segment, type Space } from './room';
import type { Element, Point2 } from './types';
import { typeLayers } from './wall';

/** 나누는 까닭. 앞에 있을수록 먼저 권한다 */
export const SPLIT_REASONS = ['floorFinish', 'wallFinish', 'floorStep', 'ceiling', 'neck', 'extension'] as const;
export type SplitReason = (typeof SPLIT_REASONS)[number];

export interface SplitCandidate {
  /** 1부터. 같은 모델의 같은 방이면 늘 같다 */
  readonly no: number;
  readonly reasons: readonly SplitReason[];
  readonly lines: readonly Segment[];
  readonly length: number;
  /** 마감이 달라 나누기를 권하는 것 */
  readonly recommended: boolean;
  /** 나누면 생기는 두 부분의 안목 면적 (mm², 큰 것부터) */
  readonly areas: readonly number[];
}

const MAX = 9;
/** 이보다 작은 조각이 생기는 선은 내놓지 않는다 (mm²) */
const SMALLEST = 0.5e6;
/** 벽의 끝으로 보는 가장 두꺼운 벽 */
const CAP = 700;

type Edge = { readonly a: Point2; readonly b: Point2; readonly u: Point2; /** 벽 속을 향한 방향 */ readonly n: Point2; readonly cap: boolean };
type Found = { reasons: SplitReason[]; lines: Segment[]; recommended: boolean };

/** 선분에서 도형 안에 든 구간들 */
function inside([a, b]: Segment, region: Region, more: readonly number[] = []): Segment[] {
  const u = unitOf(a, b);
  const L = gap(a, b);
  const ts = [0, L, ...more];
  for (const ring of [region.outer, ...region.holes]) {
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      const e = sub(q, p);
      const det = crossOf(u, e);
      if (Math.abs(det) < 1e-9) return;
      const t = crossOf(sub(p, a), e) / det;
      const s = crossOf(sub(p, a), u) / det;
      if (s >= -1e-9 && s <= 1 + 1e-9 && t > 0 && t < L) ts.push(t);
    });
  }
  ts.sort((x, y) => x - y);
  return ts.slice(1).flatMap((t, i) => (t - ts[i]! > 1 && inRegion(region, along(a, u, (t + ts[i]!) / 2)) ? [[along(a, u, ts[i]!), along(a, u, t)] as Segment] : []));
}

interface Surface {
  readonly region: Region;
  /** 무엇이 깔렸나 */
  readonly key: string;
  readonly z: number;
}

/** 두 면이 맞닿은 선 가운데 방 안에 든 것. 이어진 선은 하나의 묶음으로 */
function borders(list: readonly Surface[], room: Region, differs: (a: Surface | undefined, b: Surface | undefined) => SplitReason | null): { reason: SplitReason; lines: Segment[] }[] {
  const out: { reason: SplitReason; lines: Segment[] }[] = [];
  const probe = 25;
  const corners = list.flatMap((s) => [s.region.outer, ...s.region.holes].flat());
  for (const s of list) {
    for (const ring of [s.region.outer, ...s.region.holes]) {
      let run: { reason: SplitReason; lines: Segment[] } | null = null;
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length]!;
        const L = gap(a, b);
        if (L < 1) return;
        const u = unitOf(a, b);
        const n: Point2 = [-u[1], u[0]];
        const cuts = corners.filter((p) => Math.abs(crossOf(u, sub(p, a))) < probe).map((p) => dotOf(sub(p, a), u)).filter((t) => t > 1 && t < L - 1);
        for (const seg of inside([a, b], room, cuts)) {
          const m: Point2 = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2];
          const sides = [along(m, n, probe), along(m, n, -probe)];
          if (!sides.every((p) => inRegion(room, p))) continue; // 벽을 따라가는 변
          const [x, y] = sides.map((p) => list.find((o) => inRegion(o.region, p)));
          if (x !== s && y !== s) continue;
          const other = x === s ? y : x;
          if (other && list.indexOf(other) < list.indexOf(s)) continue; // 상대 쪽에서 이미 찾았다
          const reason = differs(s, other);
          if (!reason) continue;
          const last = run?.lines.at(-1);
          if (run && run.reason === reason && last && gap(last[1], seg[0]) < 1) {
            if (Math.abs(crossOf(unitOf(...last), u)) < 1e-3) run.lines[run.lines.length - 1] = [last[0], seg[1]];
            else run.lines.push(seg);
          } else out.push((run = { reason, lines: [seg] }));
        }
      });
      // 고리의 처음과 끝이 이어진 것
      const [first, last] = [out.find((o) => o.lines[0] && gap(o.lines[0][0], ring[0]!) < 1), run as { reason: SplitReason; lines: Segment[] } | null];
      if (first && last && first !== last && first.reason === last.reason && gap(last.lines.at(-1)![1], ring[0]!) < 1) {
        first.lines.unshift(...last.lines);
        out.splice(out.indexOf(last), 1);
      }
    }
  }
  return out;
}

/** 위에 덮인 것을 뺀 바닥의 마감면들 */
export function floorsOf(rooms: Rooms, registry: ParameterRegistry, levelId: GlobalId, room: Region): Surface[] {
  const { q } = rooms;
  const base = q.get(levelId, 'level')!.elevation;
  const box = boxOf(room);
  const list = q.all('element').flatMap((el: Element): Surface[] => {
    if (!isFloor(el) || !q.levelOf(el.id)) return [];
    const z = q.baseZ(el, registry);
    const top = typeLayers(q.typeOf(el.id)).find((l) => !l.gap);
    if (Math.abs(z - base) > 600 || !top) return [];
    const region = regionOf(el.recipe.face ?? el.recipe.profile);
    const b = boxOf(region);
    return b[0] > box[2] || b[2] < box[0] || b[1] > box[3] || b[3] < box[1] ? [] : [{ region, key: `${top.material ?? q.defaultMaterial(top.part) ?? ''}|${top.finish ?? ''}`, z }];
  }).sort((a, b) => b.z - a.z);
  return list.flatMap((s, i) => {
    const above = list.slice(0, i).map((x) => x.region);
    return (above.length ? subtract([s.region], above) : [s.region]).map((region) => ({ ...s, region }));
  });
}

export function splitCandidates(rooms: Rooms, registry: ParameterRegistry, space: Space): SplitCandidate[] {
  const { q, joins } = rooms;
  const { region, levelId } = space;
  const { z } = rooms.level(levelId)!;
  const found: Found[] = [];
  const put = (reason: SplitReason, lines: Segment[], recommended = false) => {
    const same = lines.length === 1 && found.find((f) => f.lines.length === 1 && ([[0, 1], [1, 0]] as const).some(([i, j]) => gap(f.lines[0]![0], lines[0]![i]) < 200 && gap(f.lines[0]![1], lines[0]![j]) < 200));
    if (same) {
      if (!same.reasons.includes(reason)) same.reasons.push(reason);
      same.recommended ||= recommended;
    } else found.push({ reasons: [reason], lines, recommended });
  };

  // 1. 바닥의 마감과 단차, 천장의 높이
  for (const b of borders(floorsOf(rooms, registry, levelId, region), region, (x, y) => (!x || !y ? null : x.key !== y.key ? 'floorFinish' : Math.abs(x.z - y.z) > 1 ? 'floorStep' : null))) put(b.reason, b.lines, b.reason === 'floorFinish');

  const edges: Edge[] = ringsOf(region).flatMap((ring) => {
    const n = ring.length;
    const dir = ring.map((a, i) => unitOf(a, ring[(i + 1) % n]!));
    return ring.map((a, i): Edge => {
      const u = dir[i]!;
      const b = ring[(i + 1) % n]!;
      const [prev, next] = [dir[(i + n - 1) % n]!, dir[(i + 1) % n]!];
      return { a, b, u, n: [u[1], -u[0]], cap: crossOf(prev, u) < -0.1 && crossOf(u, next) < -0.1 && dotOf(prev, next) < -0.99 && gap(a, b) <= CAP };
    });
  });
  /** 방 안으로 곧게 뻗어 처음 닿는 자리 */
  const ray = (p: Point2, d: Point2): { at: Point2; edge: Edge } | null => {
    let best: { t: number; edge: Edge } | null = null;
    for (const e of edges) {
      const w = sub(e.b, e.a);
      const det = crossOf(d, w);
      if (Math.abs(det) < 1e-6) continue;
      const t = crossOf(sub(e.a, p), w) / det;
      const s = crossOf(sub(e.a, p), d) / det;
      if (t > 1 && s >= -1e-6 && s <= 1 + 1e-6 && (!best || t < best.t)) best = { t, edge: e };
    }
    return best && { at: along(p, d, best.t), edge: best.edge };
  };

  // 2. 벽의 마감이 바뀌는 곳에서 맞은편으로
  const faces = joins.facesAlong(z);
  const turns = edges.flatMap((e) => {
    const L = gap(e.a, e.b);
    const on = faces
      .filter((f) => f.seg.every((p) => Math.abs(crossOf(e.u, sub(p, e.a))) < 1))
      .map((f) => ({ key: f.finish, ts: f.seg.map((p) => dotOf(sub(p, e.a), e.u)).sort((x, y) => x - y) as [number, number] }))
      .filter((f) => f.ts[1] > 1 && f.ts[0] < L - 1)
      .sort((x, y) => x.ts[0] - y.ts[0]);
    return on.slice(1).flatMap((f, i) => (f.key !== on[i]!.key && Math.abs(f.ts[0] - on[i]!.ts[1]) < 30 && f.ts[0] > 30 && f.ts[0] < L - 30 ? [{ p: along(e.a, e.u, f.ts[0]), n: e.n }] : []));
  });
  for (const x of turns) {
    const hit = ray(x.p, [-x.n[0], -x.n[1]]);
    // 맞은편 벽도 거기서 바뀌면 나누기를 권한다. 한쪽만이면 포인트 벽일 수 있다
    if (hit) put('wallFinish', [[x.p, hit.at]], turns.some((y) => y !== x && gap(y.p, hit.at) < 300));
  }
  const ceilings = q.elementsOn(levelId).flatMap((el): Surface[] => (isCeiling(el) ? [{ region: regionOf(el.recipe.profile), key: '', z: q.baseZ(el, registry) }] : []));
  for (const b of borders(ceilings, region, (x, y) => (Math.abs((x?.z ?? Infinity) - (y?.z ?? Infinity)) > 1 ? 'ceiling' : null))) put('ceiling', b.lines);

  // 3. 벽의 끝과 끝 사이(목), 벽을 늘인 선
  const mid = (e: Edge): Point2 => [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
  edges.forEach((e, i) => {
    if (e.cap) {
      const c = mid(e);
      const d: Point2 = [-e.n[0], -e.n[1]];
      const hit = ray(c, d);
      if (!hit) return;
      const face = hit.edge.cap && dotOf(hit.edge.n, e.n) < -0.99;
      // 두 벽의 끝이 조금 어긋났으면 가운데끼리 잇는다
      put(face ? 'neck' : 'extension', [[c, face && gap(mid(hit.edge), hit.at) < 20 ? mid(hit.edge) : hit.at]]);
      return;
    }
    const next = edges.find((x, j) => j !== i && x.a === e.b);
    if (!next || next.cap || crossOf(e.u, next.u) > -0.1) return;
    for (const d of [e.u, [-next.u[0], -next.u[1]] as Point2]) {
      const hit = ray(e.b, d);
      if (hit) put(hit.edge.cap ? 'neck' : 'extension', [[e.b, hit.at]]);
    }
  });

  const rank = (f: Found) => Math.min(...f.reasons.map((r) => SPLIT_REASONS.indexOf(r))) - (f.recommended ? 10 : 0);
  const length = (f: Found) => f.lines.reduce((n, l) => n + gap(...l), 0);
  return found
    .sort((a, b) => rank(a) - rank(b) || length(a) - length(b))
    .slice(0, 40)
    .flatMap((f) => {
      const cut = f.lines.map(([a, b]): Region => {
        const u = unitOf(a, b);
        const w: Point2 = [-u[1] * 0.1, u[0] * 0.1];
        const [p, r] = [along(a, u, -1), along(b, u, 1)];
        return { outer: [sub(p, w), sub(r, w), [r[0] + w[0], r[1] + w[1]], [p[0] + w[0], p[1] + w[1]]], holes: [] };
      });
      const areas = subtract([region], cut).map((r) => regionArea([r])).filter((x) => x > 1000).sort((a, b) => b - a);
      return areas.length > 1 && areas.at(-1)! >= SMALLEST ? [{ ...f, areas }] : [];
    })
    .slice(0, MAX)
    .map((f, i) => ({ no: i + 1, reasons: [...f.reasons].sort((a, b) => SPLIT_REASONS.indexOf(a) - SPLIT_REASONS.indexOf(b)), lines: f.lines, length: length(f), recommended: f.recommended, areas: f.areas }));
}
