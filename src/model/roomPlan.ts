// 클로드가 실을 어떻게 나눌지 판단할 재료와, 클로드가 낸 안을 풀어 보는 계산 (결정사항 2027-01-02).
// 클로드는 좌표를 긋지 않는다: 프로그램이 찾은 후보의 번호를 고르고, 나뉜 자리에 이름과 까닭을 붙인다. 모델은 바꾸지 않는다.
import { boxOf } from '../geometry/prism';
import { regionArea, regionOf, subtract } from '../geometry/clip';
import { isFamily, isFloorFamily } from './family';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { dotOf, gap, inRegion, ringsOf, sub, unitOf, along, type Rooms, type Segment, type Space } from './room';
import { floorsOf, splitCandidates, type SplitCandidate } from './roomSplit';
import type { Point2, RoomUse } from './types';

const m2 = (v: number) => Math.round(v / 1e4) / 100;
const whole = (p: Point2): Point2 => [Math.round(p[0]), Math.round(p[1])];

/** 가장자리에서 먼 안쪽의 점: 이름표를 놓을 자리 */
export function innerPoint(s: Space): Point2 {
  const rings = ringsOf(s.region);
  const [x0, y0, x1, y1] = boxOf(s.region);
  const reach = (p: Point2) =>
    Math.min(...rings.flatMap((r) => r.map((a, i) => {
      const b = r[(i + 1) % r.length]!;
      const u = unitOf(a, b);
      return gap(p, along(a, u, Math.min(Math.max(dotOf(sub(p, a), u), 0), gap(a, b))));
    })));
  let best: { p: Point2; d: number } | null = null;
  let [cx, cy, w, h] = [(x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0];
  // 성긴 격자에서 찾고, 찾은 자리 둘레를 점점 촘촘히
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i <= 14; i++) {
      for (let j = 0; j <= 14; j++) {
        const p: Point2 = [cx + (i / 14 - 0.5) * w, cy + (j / 14 - 0.5) * h];
        if (!inRegion(s.region, p)) continue;
        const d = reach(p);
        if (!best || d > best.d + 1) best = { p, d };
      }
    }
    if (best) [cx, cy] = best.p;
    [w, h] = [w / 5, h / 5];
  }
  return best ? whole(best.p) : whole(s.region.outer[0]!);
}

/** 모양이 그대로인지 보는 값 */
export const spaceSign = (s: Space): string => JSON.stringify([s.region.outer, ...s.region.holes].map((r) => r.map(whole).map(String).sort()));

/** 실의 쓰임을 짐작할 재료: 마감, 안에 놓인 것, 문과 창 */
export function spaceFacts(rooms: Rooms, registry: ParameterRegistry, s: Space) {
  const { q, joins } = rooms;
  const named = (key: string) => {
    const [material, finish] = key.split('|');
    return [q.get(material ?? '', 'material')?.name, q.get(finish ?? '', 'finish')?.name].filter(Boolean).join(' · ') || null;
  };
  const floors = new Map<string, number>();
  for (const f of floorsOf(rooms, registry, s.levelId, s.region)) {
    const area = regionArea([s.region]) - regionArea(subtract([s.region], [f.region]));
    const name = named(f.key);
    if (name && area > 1e4) floors.set(name, (floors.get(name) ?? 0) + area);
  }
  const walls = new Map<string, number>();
  const z = rooms.level(s.levelId)!.z;
  const rings = ringsOf(s.region);
  for (const ring of rings) {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const u = unitOf(a, b);
      const f = joins.faceAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [u[1], -u[0]], z);
      const name = f && named(f.finish);
      if (name) walls.set(name, (walls.get(name) ?? 0) + gap(a, b));
    });
  }
  const near = (p: Point2) => rings.some((r) => r.some((a, i) => {
    const b = r[(i + 1) % r.length]!;
    const u = unitOf(a, b);
    return gap(p, along(a, u, Math.min(Math.max(dotOf(sub(p, a), u), 0), gap(a, b)))) < 500;
  }));
  const [things, openings]: [object[], object[]] = [[], []];
  for (const el of q.elementsOn(s.levelId)) {
    if (isFamily(el)) {
      const category = q.get(q.typeOf(el.id)?.family ?? '', 'family')?.category;
      if (isFloorFamily(el)) {
        if (inRegion(s.region, el.recipe.at)) things.push({ name: el.name, category, at: whole(el.recipe.at) });
      } else if (near(el.recipe.at)) openings.push({ name: el.name, category, at: whole(el.recipe.at) });
    } else if (el.recipe.kind === 'inPlace') {
      // 인플레이스로 만든 가구: 누운 단면의 가운데로 본다
      const boxes = el.recipe.forms.flatMap((f) => ('start' in f && !('plane' in f) && !f.void ? [boxOf(regionOf(f.profile))] : []));
      if (!boxes.length) continue;
      const c: Point2 = [(Math.min(...boxes.map((b) => b[0])) + Math.max(...boxes.map((b) => b[2]))) / 2, (Math.min(...boxes.map((b) => b[1])) + Math.max(...boxes.map((b) => b[3]))) / 2];
      if (inRegion(s.region, c)) things.push({ name: el.name, at: whole(c) });
    }
  }
  const list = (m: Map<string, number>, unit: (v: number) => number) => [...m].sort((a, b) => b[1] - a[1]).map(([name, v]) => ({ name, amount: unit(v) }));
  return {
    floorFinishes: list(floors, m2),
    wallFinishes: list(walls, (v) => Math.round(v)),
    things,
    openings,
  };
}

/** 구분선을 그으면 생기는 자리들 (큰 것부터) */
export function partsOf(rooms: Rooms, s: Space, lines: readonly Segment[]): Space[] {
  if (!lines.length) return [s];
  const box = boxOf(s.region);
  const within = (b: readonly number[]) => b[0]! > box[0]! - 1 && b[1]! > box[1]! - 1 && b[2]! < box[2]! + 1 && b[3]! < box[3]! + 1;
  return rooms.withLines(s.levelId, lines).all(s.levelId).filter((x) => within(boxOf(x.region)) && inRegion(s.region, innerPoint(x)));
}

export interface PlanRoomInput {
  readonly at: Point2;
  readonly name: string;
  readonly use?: RoomUse;
  readonly habitable?: boolean;
  readonly reason?: string;
}
export interface PlanOptionInput {
  readonly title: string;
  readonly reason: string;
  readonly confidence: 'high' | 'low';
  /** 고른 후보의 번호 */
  readonly splits: readonly number[];
  readonly rooms: readonly PlanRoomInput[];
}
export interface PlanRoom extends PlanRoomInput {
  readonly space: Space;
}
export interface PlanOption extends Omit<PlanOptionInput, 'rooms'> {
  readonly lines: readonly Segment[];
  readonly rooms: readonly PlanRoom[];
}

/** 안이 맞지 않는 까닭. 클로드가 고쳐 다시 낼 수 있게 나뉜 자리들을 함께 준다 */
export class PlanError extends Error {
  constructor(
    readonly code: 'open' | 'taken' | 'split' | 'rooms',
    message: string,
    readonly parts?: readonly object[],
  ) {
    super(message);
  }
}

export const describePart = (rooms: Rooms, registry: ParameterRegistry, s: Space) => ({ at: innerPoint(s), legalArea: m2(s.legal), netArea: m2(s.net), ...spaceFacts(rooms, registry, s) });

/** 그 자리에 이미 있는 실 */
export const roomIn = (rooms: Rooms, s: Space) => rooms.q.roomsOn(s.levelId).find((r) => inRegion(s.region, r.at));

/** 안 하나를 푼다: 후보 번호 → 구분선, 이름마다 나뉜 자리. 자리 하나에 이름 하나가 꼭 있어야 한다 */
export function readOption(rooms: Rooms, registry: ParameterRegistry, s: Space, candidates: readonly SplitCandidate[], o: PlanOptionInput): PlanOption {
  const picked = [...new Set(o.splits)].map((no) => {
    const c = candidates.find((x) => x.no === no);
    if (!c) throw new PlanError('split', `「${o.title}」: ${no}번 후보가 없음. 있는 번호: ${candidates.map((x) => x.no).join(', ') || '없음'}`);
    return c;
  });
  const lines = picked.flatMap((c) => c.lines);
  const parts = partsOf(rooms, s, lines);
  const wrong = (message: string) => new PlanError('rooms', `「${o.title}」: ${message}. parts의 자리마다 rooms를 하나씩, at은 그 자리 안의 점으로 낼 것`, parts.map((p) => describePart(rooms, registry, p)));
  const used = new Set<Space>();
  const list = o.rooms.map((r): PlanRoom => {
    const space = parts.find((p) => inRegion(p.region, r.at));
    if (!space) throw wrong(`${r.name}의 at이 이 자리 안에 있지 않음`);
    if (used.has(space)) throw wrong(`${r.name}이 다른 실과 같은 자리에 있음`);
    used.add(space);
    return { ...r, name: r.name.trim(), at: innerPoint(space), space };
  });
  if (used.size < parts.length) throw wrong(`나뉜 자리 ${parts.length}곳 가운데 ${parts.length - used.size}곳에 이름이 없음`);
  return { title: o.title, reason: o.reason, confidence: o.confidence, splits: picked.map((c) => c.no), lines, rooms: list };
}

/** 제안을 낼 자리 찾기: 둘러싸여 있고 실이 아직 없어야 한다 */
export function planSpace(rooms: Rooms, levelId: GlobalId, at: Point2): Space {
  const s = rooms.at(levelId, at);
  if (!s) throw new PlanError('open', `(${at.join(', ')})은 벽과 실 구분선으로 둘러싸인 자리가 아님`);
  const room = roomIn(rooms, s);
  if (room) throw new PlanError('taken', `이미 실이 있는 자리: ${room.name}. 사용자가 정한 것은 다시 나누지 않음`);
  return s;
}

/** 레벨의 둘러싸인 자리들과 후보 (클로드가 읽는다) */
export function roomAreas(rooms: Rooms, registry: ParameterRegistry, levelId: GlobalId) {
  return rooms.all(levelId).filter((s) => s.net > 0.1e6).map((s) => {
    const room = roomIn(rooms, s);
    return {
      ...describePart(rooms, registry, s),
      ...(room ? { room: { id: room.id, name: room.name } } : {
        candidates: splitCandidates(rooms, registry, s).map((c) => ({ no: c.no, reasons: c.reasons, recommended: c.recommended, length: Math.round(c.length), lines: c.lines.map((l) => l.map(whole)), netAreas: c.areas.map(m2) })),
      }),
    };
  });
}
