// 면적선 명령 (결정사항 2027-01-02 (4)): 법정 면적을 재는 선을 밀고 당기기, 바깥 경계를 새로 정하기, 자동으로 되돌리기
import { regionArea, unite, type Region } from '../geometry/clip';
import { mergeShifts, sameSeen, seenOf, withOutline, type ShiftInput } from '../model/areaLine';
import type { GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import { Rooms } from '../model/room';
import type { Transaction } from '../model/store';
import { AREA_BASES, type AreaLine, type Point2 } from '../model/types';
import { isWall } from '../model/wall';
import { squareMeters } from './rooms';
import { CommandError, defineCommand } from './types';

const globalId = { type: 'string', pattern: '^[0-3][0-9A-Za-z_$]{21}$' } as const;
const ring = { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, minItems: 3 } as const;

function lineOf(tx: Transaction, levelId: GlobalId, newId: () => GlobalId): AreaLine {
  if (!tx.get(levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${levelId}`);
  return tx.query().all('areaLine').find((a) => a.levelId === levelId) ?? { kind: 'areaLine', id: newId(), levelId };
}
const roomsWith = (tx: Transaction, registry: ParameterRegistry, a: AreaLine) => Rooms.of(tx.query(), registry).withArea(a);
/** 남은 것이 없으면 지운다 */
function save(tx: Transaction, a: AreaLine): void {
  const had = tx.get(a.id, 'areaLine');
  if (!(a.shifts || a.add || a.cut)) had && tx.remove(a.id);
  else if (had) tx.put(a);
  else tx.add(a);
}
const total = (rooms: Rooms, levelId: GlobalId) => squareMeters(regionArea(rooms.outline(levelId).regions));

export const areaLineShift = defineCommand<{ levelId: GlobalId; shifts: ShiftInput[] }, { outlineArea: number }>({
  name: 'areaLine.shift',
  termKey: 'command.areaLine.shift',
  description: '법정 면적을 재는 선을 벽마다 옮긴다. 경계의 꼭짓점 수는 그대로이고 벽이 움직이면 따라간다. outer = 외기에 면한 곳: 자동으로 정한 선에서 바깥으로 + mm, 또는 기준 core 구조 중심선·center 벽 전체의 중심선·inside 안쪽 마감면·outside 바깥 마감면. inner = 실과 실 사이: 자동(벽 전체의 중심)에서 벽 선 a→b의 왼쪽으로 + mm. 0이나 null은 자동으로. 벽의 두 면 사이를 넘지 못한다. 휜 벽은 안 된다. 사용자가 까닭을 말했을 때만 쓴다.',
  argsSchema: {
    type: 'object',
    properties: {
      levelId: globalId,
      shifts: { type: 'array', minItems: 1, items: { type: 'object', properties: { wallId: globalId, outer: { oneOf: [{ type: ['number', 'null'] }, { enum: [...AREA_BASES] }] }, inner: { type: ['number', 'null'] } }, required: ['wallId'], minProperties: 2, additionalProperties: false } },
    },
    required: ['levelId', 'shifts'],
    additionalProperties: false,
  },
  run(args, { tx, registry, newId }) {
    const was = lineOf(tx, args.levelId, newId);
    // 고친 경계를 다시 봐야 하는 상태였으면 그대로 알린다
    const fresh = was.seen && sameSeen(was.seen, seenOf(roomsWith(tx, registry, was).outline(args.levelId).base));
    for (const s of args.shifts) {
      const w = tx.get(s.wallId, 'element');
      if (!isWall(w)) throw new CommandError('wall.notWall', `벽이 아님: ${s.wallId}`);
      if (w.recipe.line.mid) throw new CommandError('areaLine.curved', '휜 벽의 면적선은 옮길 수 없음');
    }
    const next = mergeShifts(was, args.shifts);
    const rooms = roomsWith(tx, registry, next);
    save(tx, fresh ? { ...next, seen: seenOf(rooms.outline(args.levelId).base) } : next);
    return { outlineArea: total(rooms, args.levelId) };
  },
});

export const areaLineSetOutline = defineCommand<{ levelId: GlobalId; profiles: { profile: Point2[]; holes?: Point2[][] }[] }, { outlineArea: number }>({
  name: 'areaLine.setOutline',
  termKey: 'command.areaLine.setOutline',
  description: '층의 법정 면적을 재는 바깥 경계를 통째로 새로 정한다(발코니를 넣거나 필로티를 빼는 것처럼 벽의 선만으로 안 될 때). profiles = 닫힌 선들([x,y] 절대 좌표 mm, 호는 잘게 나눈 점), holes = 그 안에서 뺄 구멍. 자동 경계와의 차이만 저장하므로 나머지는 벽을 따라간다. 실을 나누던 선은 새 경계까지 저절로 이어지고, 더한 자리는 가장 길게 닿은 실에 붙는다. 사용자가 까닭을 말했을 때만 쓴다.',
  argsSchema: {
    type: 'object',
    properties: { levelId: globalId, profiles: { type: 'array', minItems: 1, items: { type: 'object', properties: { profile: ring, holes: { type: 'array', items: ring } }, required: ['profile'], additionalProperties: false } } },
    required: ['levelId', 'profiles'],
    additionalProperties: false,
  },
  run(args, { tx, registry, newId }) {
    const { add: _a, cut: _c, seen: _s, ...rest } = lineOf(tx, args.levelId, newId);
    const base = roomsWith(tx, registry, rest).outline(args.levelId).base;
    if (!base.length) throw new CommandError('areaLine.empty', '이 층에 둘러싸인 자리가 없음');
    const next = unite(args.profiles.map((p): Region => ({ outer: p.profile, holes: p.holes ?? [] })));
    if (!next.length) throw new CommandError('areaLine.flat', '경계의 넓이가 없음');
    const line = withOutline(rest, base, next);
    save(tx, line);
    return { outlineArea: total(roomsWith(tx, registry, line), args.levelId) };
  },
});

export const areaLineReset = defineCommand<{ levelId: GlobalId }, null>({
  name: 'areaLine.reset',
  termKey: 'command.areaLine.reset',
  description: '그 층의 면적선을 고친 것을 모두 버리고 자동으로 정한 선으로 되돌린다.',
  argsSchema: { type: 'object', properties: { levelId: globalId }, required: ['levelId'], additionalProperties: false },
  run(args, { tx, newId }) {
    const a = lineOf(tx, args.levelId, newId);
    if (tx.get(a.id, 'areaLine')) tx.remove(a.id);
    return null;
  },
});

/** 벽이 바뀐 뒤의 경계를 사람이 보고 그대로 두기로 함 */
export const areaLineConfirm = defineCommand<{ levelId: GlobalId }, null>({
  name: 'areaLine.confirm',
  termKey: 'command.areaLine.confirm',
  description: '자유롭게 고친 경계를 벽이 바뀐 뒤에 다시 보고 그대로 둔다(다시 보라는 알림을 끈다). 사용자가 확인했다고 말했을 때만 쓴다.',
  argsSchema: { type: 'object', properties: { levelId: globalId }, required: ['levelId'], additionalProperties: false },
  run(args, { tx, registry, newId }) {
    const a = lineOf(tx, args.levelId, newId);
    if (a.seen) tx.put({ ...a, seen: seenOf(roomsWith(tx, registry, a).outline(args.levelId).base) });
    return null;
  },
});

export const areaLineCommands = [areaLineShift, areaLineSetOutline, areaLineReset, areaLineConfirm];
