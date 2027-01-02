// 실과 실 구분선 명령 (결정사항 2027-01-01 (6))
import { stored as t } from '../i18n';
import { relation } from '../model/factory';
import type { GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import { gap, roomLineEnds, Rooms, type Segment, type Space } from '../model/room';
import type { Transaction } from '../model/store';
import { FLOOR_AREA_CHOICES, ROOM_USES, type FloorAreaChoice, type Point2, type Room, type RoomLine, type RoomUse } from '../model/types';
import { roundInput } from '../model/units';
import { CommandError, defineCommand } from './types';

const globalId = { type: 'string', pattern: '^[0-3][0-9A-Za-z_$]{21}$' } as const;
const ids = { type: 'array', items: globalId, minItems: 1, uniqueItems: true } as const;
const point2 = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } as const;
const fields = {
  name: { type: 'string', pattern: '\\S' },
  number: { type: ['string', 'null'], pattern: '\\S', maxLength: 50 },
  use: { enum: [...ROOM_USES] },
  habitable: { type: 'boolean' },
  floorArea: { enum: [...FLOOR_AREA_CHOICES, null] },
} as const;

interface RoomFields {
  name?: string;
  number?: string | null;
  use?: RoomUse;
  habitable?: boolean;
  floorArea?: FloorAreaChoice | null;
}

const round2 = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
/** 제곱미터, 소수 둘째 자리까지 */
export const squareMeters = (mm2: number): number => Math.round(mm2 / 1e4) / 100;

function roomOf(tx: Transaction, id: GlobalId): Room {
  const r = tx.get(id, 'room');
  if (!r) throw new CommandError('room.notFound', `없는 실: ${id}`);
  return r;
}
function lineOf(tx: Transaction, id: GlobalId): RoomLine {
  const l = tx.get(id, 'roomLine');
  if (!l) throw new CommandError('roomLine.notFound', `없는 실 구분선: ${id}`);
  return l;
}
function levelOf(tx: Transaction, id: GlobalId): void {
  if (!tx.get(id, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${id}`);
}
/** 둘러싸인 자리이고 다른 실이 없어야 한다 */
function placeFor(tx: Transaction, registry: ParameterRegistry, levelId: GlobalId, at: Point2, own?: GlobalId): Space {
  const q = tx.query();
  const rooms = Rooms.of(q, registry);
  const space = rooms.at(levelId, at);
  if (!space) throw new CommandError('room.open', '벽과 실 구분선으로 둘러싸인 자리가 아님');
  const other = q.roomsOn(levelId).find((r) => r.id !== own && rooms.at(levelId, r.at) === space);
  if (other) throw new CommandError('room.taken', `이미 실이 있는 자리: ${other.name}`);
  return space;
}
/** 값을 정리해 넣는다. 기본값은 저장하지 않는다 */
function filled(r: Room, f: RoomFields): Room {
  const { number, use, habitable, floorArea, ...rest } = r;
  // 종류를 바꾸면 전에 정한 것은 뜻이 달라진다(장애인용 등). 함께 정하지 않았으면 규칙대로 돌린다
  const choice = f.floorArea === undefined ? (f.use && f.use !== (use ?? 'room') ? undefined : floorArea) : (f.floorArea ?? undefined);
  const next = { number: f.number === undefined ? number : f.number?.trim() || undefined, use: f.use ?? use, habitable: f.habitable ?? habitable };
  return {
    ...rest,
    name: f.name?.trim() ?? r.name,
    ...(next.number ? { number: next.number } : {}),
    ...(next.use && next.use !== 'room' ? { use: next.use } : {}),
    ...(next.habitable ? { habitable: true as const } : {}),
    ...(choice ? { floorArea: choice } : {}),
  };
}

export const roomCreate = defineCommand<{ levelId: GlobalId; at: Point2 } & RoomFields, { roomId: GlobalId; netArea: number; legalArea: number }>({
  name: 'room.create',
  termKey: 'command.room.create',
  description:
    '점(at)이 든 자리에 실을 만든다. 경계는 벽과 실 구분선(roomLine)이고, 문·창·문짝 없는 개구부는 막힌 것으로 본다. 둘러싸이지 않은 자리는 room.open으로 거부하니 roomLine.create로 먼저 막는다. 한 자리에 실은 하나(room.taken). use = room(기본)·stair 계단실·elevator 승강로·shaft 샤프트·void 오픈(아래층에서 트여 올라와 바닥이 없는 자리. 위층 쪽의 실에 쓴다), habitable = 건축법의 거실. floorArea = 층 바닥면적에 in 넣음·out 뺌(없으면 종류의 규칙대로. 승강로는 장애인용이면 out, 아니면 in을 사용자에게 물어 정한다). 결과의 면적은 m²: netArea 안목(마감면까지), legalArea 법정(벽 전체의 중심선까지, 외단열 외벽은 구조의 중심선까지). 벽이 바뀌면 면적은 저절로 따라간다.',
  argsSchema: { type: 'object', properties: { levelId: globalId, at: point2, ...fields }, required: ['levelId', 'at'], additionalProperties: false },
  run(args, { tx, registry, newId }) {
    levelOf(tx, args.levelId);
    const at = round2(args.at);
    const space = placeFor(tx, registry, args.levelId, at);
    const room = filled({ kind: 'room', ifcClass: 'IfcSpace', id: newId(), name: t('room.defaultName'), at }, args);
    tx.add(room, relation('aggregates', args.levelId, room.id, newId));
    return { roomId: room.id, netArea: squareMeters(space.net), legalArea: squareMeters(space.legal) };
  },
});

/** 제안을 받아들일 때 화면이 부른다: 구분선과 실을 한 단계로 */
export const roomArrange = defineCommand<{ areas: { levelId: GlobalId; lines: { a: Point2; b: Point2 }[]; rooms: ({ at: Point2 } & RoomFields)[] }[] }, { roomIds: GlobalId[]; roomLineIds: GlobalId[] }>({
  name: 'room.arrange',
  termKey: 'command.room.arrange',
  internal: true,
  description: '여러 자리를 구분선으로 나누고 나뉜 자리마다 실을 만든다. 클로드의 제안을 사용자가 받아들일 때 쓴다(결정사항 2027-01-02).',
  argsSchema: {
    type: 'object',
    properties: {
      areas: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            levelId: globalId,
            lines: { type: 'array', items: { type: 'object', properties: { a: point2, b: point2 }, required: ['a', 'b'], additionalProperties: false } },
            rooms: { type: 'array', minItems: 1, items: { type: 'object', properties: { at: point2, ...fields }, required: ['at'], additionalProperties: false } },
          },
          required: ['levelId', 'lines', 'rooms'],
          additionalProperties: false,
        },
      },
    },
    required: ['areas'],
    additionalProperties: false,
  },
  run(args, { tx, registry, newId }) {
    const [roomIds, roomLineIds]: [GlobalId[], GlobalId[]] = [[], []];
    for (const { levelId, lines, rooms } of args.areas) {
      levelOf(tx, levelId);
      if (lines.length) {
        const now = Rooms.of(tx.query(), registry);
        const made = lines.map(({ a, b }): RoomLine => ({ kind: 'roomLine', id: newId(), levelId, ends: endsOf([a, b], levelId, now) }));
        tx.add(...made);
        roomLineIds.push(...made.map((l) => l.id));
      }
      for (const r of rooms) {
        const at = round2(r.at);
        placeFor(tx, registry, levelId, at);
        const room = filled({ kind: 'room', ifcClass: 'IfcSpace', id: newId(), name: t('room.defaultName'), at }, r);
        tx.add(room, relation('aggregates', levelId, room.id, newId));
        roomIds.push(room.id);
      }
    }
    return { roomIds, roomLineIds };
  },
});

export const roomEdit = defineCommand<{ roomId: GlobalId; at?: Point2 } & RoomFields, { roomId: GlobalId }>({
  name: 'room.edit',
  termKey: 'command.room.edit',
  description: '실의 이름, 번호(null이면 없앰), 종류(use), 거실 여부(habitable), 층 바닥면적에 넣을지(floorArea: in·out, null이면 종류의 규칙대로. 종류를 바꾸면 규칙대로 돌아감), 자리(at = 실 안의 점이자 이름표의 자리)를 바꾼다. 면적은 계산하는 값이라 고칠 수 없다.',
  argsSchema: { type: 'object', properties: { roomId: globalId, at: point2, ...fields }, required: ['roomId'], minProperties: 2, additionalProperties: false },
  run(args, { tx, registry }) {
    const r = roomOf(tx, args.roomId);
    const at = args.at ? round2(args.at) : r.at;
    if (args.at) placeFor(tx, registry, tx.query().levelOfRoom(r.id)!.id, at, r.id);
    tx.put({ ...filled(r, args), at });
    return { roomId: r.id };
  },
});

export const roomSetFloorArea = defineCommand<{ ids: GlobalId[]; floorArea: FloorAreaChoice | null }, null>({
  name: 'room.setFloorArea',
  termKey: 'command.room.setFloorArea',
  description: '실 여러 개를 층 바닥면적에 넣을지(in) 뺄지(out) 한 번에 정한다. null이면 종류의 규칙대로. 층마다 있는 같은 승강기의 승강로를 장애인용(out)이나 일반용(in)으로 정할 때 쓴다. 장애인용인지는 사용자에게 묻는다.',
  argsSchema: { type: 'object', properties: { ids, floorArea: fields.floorArea }, required: ['ids', 'floorArea'], additionalProperties: false },
  run(args, { tx }) {
    for (const id of args.ids) tx.put(filled(roomOf(tx, id), { floorArea: args.floorArea }));
    return null;
  },
});

export const roomDelete = defineCommand<{ ids: GlobalId[] }, null>({
  name: 'room.delete',
  termKey: 'command.room.delete',
  description: '실을 지운다. 벽과 실 구분선은 그대로다.',
  argsSchema: { type: 'object', properties: { ids }, required: ['ids'], additionalProperties: false },
  run(args, { tx }) {
    for (const id of args.ids) tx.remove(roomOf(tx, id).id, { withRelations: true });
    return null;
  },
});

export const roomLineCreate = defineCommand<{ levelId: GlobalId; lines: { a: Point2; b: Point2 }[] }, { roomLineIds: GlobalId[] }>({
  name: 'roomLine.create',
  termKey: 'command.roomLine.create',
  description:
    '벽이 없는 곳에 실의 경계(실 구분선)를 긋는다. 두께가 없고 면적에 영향을 주지 않는다. 끝이 벽에 닿으면(5 mm 안) 벽에 붙어 벽을 따라간다. 나뉘는 자리에 이미 실이 있으면 점이 든 쪽의 실로 남고, 반대쪽은 room.create로 더한다. 실내재료마감상세도를 그리기 좋게 바닥이나 벽의 재료가 달라지는 곳에서 나눈다.',
  argsSchema: {
    type: 'object',
    properties: { levelId: globalId, lines: { type: 'array', minItems: 1, items: { type: 'object', properties: { a: point2, b: point2 }, required: ['a', 'b'], additionalProperties: false } } },
    required: ['levelId', 'lines'],
    additionalProperties: false,
  },
  run(args, { tx, registry, newId }) {
    levelOf(tx, args.levelId);
    const rooms = Rooms.of(tx.query(), registry);
    const made = args.lines.map(({ a, b }): RoomLine => ({ kind: 'roomLine', id: newId(), levelId: args.levelId, ends: endsOf([a, b], args.levelId, rooms) }));
    tx.add(...made);
    return { roomLineIds: made.map((l) => l.id) };
  },
});

function endsOf(seg: Segment, levelId: GlobalId, rooms: Rooms): RoomLine['ends'] {
  if (gap(...seg) < 10) throw new CommandError('roomLine.short', '실 구분선이 너무 짧음');
  return roomLineEnds(seg, levelId, rooms);
}

export const roomLineEdit = defineCommand<{ roomLineId: GlobalId; a: Point2; b: Point2 }, { roomLineId: GlobalId }>({
  name: 'roomLine.edit',
  termKey: 'command.roomLine.edit',
  description: '실 구분선의 두 끝을 옮긴다. 벽에 닿은 끝은 그 벽에 붙는다.',
  argsSchema: { type: 'object', properties: { roomLineId: globalId, a: point2, b: point2 }, required: ['roomLineId', 'a', 'b'], additionalProperties: false },
  run(args, { tx, registry }) {
    const l = lineOf(tx, args.roomLineId);
    tx.put({ ...l, ends: endsOf([args.a, args.b], l.levelId, Rooms.of(tx.query(), registry)) });
    return { roomLineId: l.id };
  },
});

export const roomLineDelete = defineCommand<{ ids: GlobalId[] }, null>({
  name: 'roomLine.delete',
  termKey: 'command.roomLine.delete',
  description: '실 구분선을 지운다. 양쪽이 한 자리가 되어 실이 둘이면 면적은 둘 다 합친 자리의 것이 되니 하나를 room.delete로 지운다.',
  argsSchema: { type: 'object', properties: { ids }, required: ['ids'], additionalProperties: false },
  run(args, { tx }) {
    for (const id of args.ids) tx.remove(lineOf(tx, id).id);
    return null;
  },
});

export const roomCommands = [roomCreate, roomArrange, roomEdit, roomSetFloorArea, roomDelete, roomLineCreate, roomLineEdit, roomLineDelete];
