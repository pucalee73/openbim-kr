// 층별 면적표 (결정사항 2027-01-02 (3)): 실의 법정 면적을 층마다 더한다. 표는 저장하지 않고 늘 모델에서 계산한다.
//
// - 넣고 빼는 기준은 `knowledge/areaRules.json`. 실마다 사용자가 정한 것(room.floorArea)이 있으면 그것이 먼저다
// - 실마다 소수 둘째 자리로 반올림한 뒤 더한다 → 표에 보이는 숫자를 더하면 합계와 같다
import { intersect, regionArea, regionOf, type Region } from '../geometry/clip';
import rules from '../knowledge/areaRules.json';
import { isFloor } from './floor';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import type { ModelQuery } from './query';
import { Rooms, type Space } from './room';
import { innerPoint } from './roomPlan';
import type { Level, Point2, Room, RoomUse } from './types';

export interface AreaRule {
  readonly use: RoomUse;
  /** ask = 장애인용인지 물어야 함 (정할 때까지 넣음), floor = 그 자리에 바닥이 있으면 넣음 */
  readonly count: 'in' | 'out' | 'ask' | 'floor';
  readonly basis: string;
  readonly note: string;
}
export const areaRule = (use: RoomUse): AreaRule => (rules as AreaRule[]).find((r) => r.use === use)!;

export type AreaReason = 'use' | 'own' | 'ask' | 'floor' | 'noFloor' | 'unknownFloor';
/** 사람이 봐야 하는 것 */
export type AreaCheck = 'elevator' | 'shaft' | 'bare' | 'open' | 'twin';

export interface AreaRow {
  readonly room: Room;
  /** 법정 면적 (mm², 0.01 m²로 반올림). 둘러싸이지 않은 실은 0 */
  readonly area: number;
  readonly counted: boolean;
  readonly reason: AreaReason;
  readonly check?: AreaCheck;
  /** 면적선을 고쳤을 때 자동으로 잰 면적 (달라졌을 때만) */
  readonly auto?: number;
}
export interface LevelAreas {
  readonly level: Level;
  readonly rows: readonly AreaRow[];
  /** 둘러싸였는데 실이 없는 자리 */
  readonly unassigned: readonly { readonly at: Point2; readonly area: number }[];
  readonly counted: number;
  readonly excluded: number;
  /** 면적선을 고쳤나. stale = 자유롭게 고친 뒤 벽이 바뀌어 다시 봐야 함 */
  readonly line: 'edited' | 'stale' | null;
  /** 면적선에 더했지만 어느 실에도 닿지 않은 조각 (합계에 안 들어감) */
  readonly loose: number;
}
export interface AreaTable {
  readonly levels: readonly LevelAreas[];
  readonly counted: number;
  readonly excluded: number;
  /** 확인할 것의 수 (실 없는 자리도 하나씩 셈) */
  readonly checks: number;
}

/** 이보다 작은 빈틈은 실 없는 자리로 알리지 않는다 (실 나누기와 같음) */
const SMALL = 0.3e6;
const fine = (mm2: number): number => Math.round(mm2 / 1e4) * 1e4;
const sum = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0);

/** 레벨에 놓인 바닥들의 도형 (마감만이 아니라 바닥 전체) */
function floorRegions(q: ModelQuery, registry: ParameterRegistry, level: Level): Region[] {
  return q.all('element').flatMap((el) => (isFloor(el) && q.levelOf(el.id) && Math.abs(q.baseZ(el, registry) - level.elevation) <= 600 ? [regionOf(el.recipe.profile)] : []));
}

function judge(room: Room, space: Space, floors: readonly Region[]): Pick<AreaRow, 'counted' | 'reason' | 'check'> {
  if (room.floorArea) return { counted: room.floorArea === 'in', reason: 'own' };
  const { count } = areaRule(room.use ?? 'room');
  if (count === 'out') return { counted: false, reason: 'use' };
  if (count === 'ask') return { counted: true, reason: 'ask', check: 'elevator' };
  const covered = floors.length ? regionArea(intersect([space.region], floors)) / (regionArea([space.region]) || 1) : null;
  if (count === 'floor') return covered === null ? { counted: true, reason: 'unknownFloor', check: 'shaft' } : covered >= 0.5 ? { counted: true, reason: 'floor' } : { counted: false, reason: 'noFloor' };
  // 바닥을 그린 층인데 이 실에만 바닥이 없으면 오픈을 보통 실로 둔 것일 수 있다
  return { counted: true, reason: 'use', ...(room.use !== 'stair' && covered !== null && covered < 0.1 ? { check: 'bare' as const } : {}) };
}

export function levelAreas(q: ModelQuery, registry: ParameterRegistry, level: Level): LevelAreas {
  const rooms = Rooms.of(q, registry);
  const floors = floorRegions(q, registry, level);
  const edited = !!rooms.areaLineOf(level.id);
  const taken = new Set<Space>();
  const rows = q.roomsOn(level.id).map((room): AreaRow => {
    const space = rooms.of(room);
    if (!space) return { room, area: 0, counted: false, reason: 'use', check: 'open' };
    // 한 자리에 실이 둘이면 한 번만 센다
    if (taken.has(space)) return { room, area: 0, counted: false, reason: 'use', check: 'twin' };
    taken.add(space);
    const plain = edited ? fine(rooms.auto.at(level.id, room.at)?.legal ?? 0) : null;
    return { room, area: fine(space.legal), ...(plain !== null && plain !== fine(space.legal) ? { auto: plain } : {}), ...judge(room, space, floors) };
  });
  // 번호가 있는 실이 먼저, 번호 순서로 (2가 10보다 앞)
  rows.sort((a, b) => (a.room.number ? 0 : 1) - (b.room.number ? 0 : 1) || (a.room.number ?? '').localeCompare(b.room.number ?? '', 'ko', { numeric: true }));
  const unassigned = rooms.all(level.id).filter((s) => !taken.has(s) && s.net >= SMALL).map((s) => ({ at: innerPoint(s), area: fine(s.legal) }));
  const o = edited ? rooms.outline(level.id) : null;
  return { level, rows, unassigned, line: o ? (o.stale ? 'stale' : 'edited') : null, loose: o ? fine(regionArea(o.orphans)) : 0, counted: sum(rows.filter((r) => r.counted).map((r) => r.area)), excluded: sum(rows.filter((r) => !r.counted).map((r) => r.area)) };
}

/** 실이나 둘러싸인 자리가 있는 층만, 아래층부터 */
export function areaTable(q: ModelQuery, registry: ParameterRegistry): AreaTable {
  const levels = [...q.levels()].sort((a, b) => a.elevation - b.elevation).map((l) => levelAreas(q, registry, l)).filter((l) => l.rows.length || l.unassigned.length);
  return {
    levels,
    counted: sum(levels.map((l) => l.counted)),
    excluded: sum(levels.map((l) => l.excluded)),
    checks: sum(levels.map((l) => l.unassigned.length + l.rows.filter((r) => r.check).length + (l.line === 'stale' ? 1 : 0) + (l.loose ? 1 : 0))),
  };
}

/** 같은 승강기의 승강로들: 위아래 층에서 같은 자리에 있는 승강로. 자기 자신도 든다 */
export function liftOf(q: ModelQuery, registry: ParameterRegistry, roomId: GlobalId): GlobalId[] {
  const room = q.get(roomId, 'room');
  if (room?.use !== 'elevator') return [roomId];
  const rooms = Rooms.of(q, registry);
  const own = rooms.of(room);
  if (!own) return [roomId];
  return q.all('room').filter((r) => {
    if (r.id === roomId) return true;
    const s = r.use === 'elevator' ? rooms.of(r) : null;
    return !!s && s.levelId !== own.levelId && regionArea(intersect([s.region], [own.region])) > Math.min(s.net, own.net) / 2;
  }).map((r) => r.id);
}

/** 실 하나가 면적표에서 어떻게 세어지는가 */
export function areaRowOf(q: ModelQuery, registry: ParameterRegistry, roomId: GlobalId): AreaRow | null {
  const level = q.levelOfRoom(roomId);
  return (level && levelAreas(q, registry, level).rows.find((r) => r.room.id === roomId)) ?? null;
}

