// 치수와 치수 유형 명령 (결정사항 2026-12-29 (3))
import { DIMENSION_DEFAULTS, dimensionLayout, isDrawing, layoutMarks, measureDir, resolveRef, TICKS, type DimensionMark } from '../model/dimension';
import type { GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import type { Transaction } from '../model/store';
import type { Dimension, DimensionRef, DimensionType, Point2 } from '../model/types';
import { roundInput } from '../model/units';
import { WALL_LOCATIONS } from '../model/wall';
import { CommandError, defineCommand } from './types';

const globalId = { type: 'string', pattern: '^[0-3][0-9A-Za-z_$]{21}$' } as const;
const point2 = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } as const;
const nonBlank = { type: 'string', pattern: '\\S' } as const;
const to = (kind: string, at?: object) => ({ type: 'object', properties: { kind: { const: kind }, id: globalId, ...(at ? { at } : {}) }, required: ['kind', 'id', ...(at ? ['at'] : [])], additionalProperties: false });
const refSchema = {
  oneOf: [
    to('wall', { enum: [...WALL_LOCATIONS] }), to('wallEnd', { enum: ['a', 'b'] }), to('wallZ', { enum: ['top', 'bottom'] }),
    to('opening', { enum: ['left', 'right', 'center', 'top', 'bottom'] }), to('plate', { enum: ['top', 'slabTop', 'slabBottom', 'bottom'] }),
    to('edge', { type: 'string', pattern: '^\\d+/\\d+$' }), to('level'), to('refPlane'),
    { type: 'object', properties: { kind: { const: 'point' }, at: point2 }, required: ['kind', 'at'], additionalProperties: false },
  ],
} as const;
const refsSchema = { type: 'array', items: refSchema, minItems: 2, uniqueItems: true } as const;

const round2 = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
const tidy = (refs: readonly DimensionRef[]): DimensionRef[] => refs.map((r) => (r.kind === 'point' ? { kind: 'point', at: round2(r.at) } : { ...r }));

function dimOf(tx: Transaction, id: GlobalId): Dimension {
  const d = tx.get(id, 'dimension');
  if (!d) throw new CommandError('dimension.notFound', `없는 치수: ${id}`);
  return d;
}
function typeOf(tx: Transaction, id: GlobalId): DimensionType {
  const t = tx.get(id, 'dimensionType');
  if (!t) throw new CommandError('dimensionType.notFound', `없는 치수 유형: ${id}`);
  return t;
}
/** 재는 방향을 정하고, 잴 수 없으면 까닭을 알린다 */
function checked(tx: Transaction, registry: ParameterRegistry, viewId: GlobalId, refs: readonly DimensionRef[], hint: Point2 | undefined, through: Point2): Point2 {
  const q = tx.query();
  const view = q.get(viewId, 'view');
  if (!view) throw new CommandError('view.notFound', `없는 뷰: ${viewId}`);
  if (!isDrawing(view)) throw new CommandError('dimension.view', '치수는 평면도·단면도·입면도에만 넣는다');
  const marks = refs.map((r) => resolveRef(r, view, q, registry));
  const lost = marks.findIndex((m) => !m);
  if (lost >= 0) throw new CommandError('dimension.ref', `이 뷰에서 잴 수 없는 자리: ${JSON.stringify(refs[lost])}`);
  const L = hint ? Math.hypot(...hint) : 0;
  const dir = measureDir(marks as DimensionMark[], L > 1e-9 ? [hint![0] / L, hint![1] / L] : [1, 0]);
  if (!dir) throw new CommandError('dimension.parallel', '나란하지 않은 자리는 한 치수로 잴 수 없음');
  if (!layoutMarks(marks as DimensionMark[], dir, through)) throw new CommandError('dimension.zero', '같은 자리라 잴 거리가 없음');
  return dir;
}

export const dimensionCreate = defineCommand<{ viewId: GlobalId; refs: DimensionRef[]; through: Point2; dir?: Point2; typeId?: GlobalId }, { dimensionId: GlobalId; values: number[] }>({
  name: 'dimension.create',
  termKey: 'command.dimension.create',
  description:
    '평면도·단면도·입면도에 치수를 넣는다. refs의 자리를 차례와 상관없이 한 줄로 이어 재고, 모델이 바뀌면 숫자가 따라 바뀐다. 자리의 종류: wall(벽의 면이나 중심. at = coreExterior 구조 바깥면·coreInterior 구조 안쪽면·finishExterior·finishInterior 마감면·coreCenter 구조 중심·wallCenter), wallEnd(a 시작 끝·b 마지막 끝), opening(문·창의 left·right·center, 옆에서 본 뷰의 top·bottom), edge(바닥·익스트루전 경계의 변. "변 번호/변의 수"), level·refPlane, 옆에서 본 뷰의 plate(바닥의 top·slabTop·slabBottom·bottom, 천장의 bottom)와 wallZ(벽의 top·bottom), point(움직이지 않는 점). through = 치수선이 지나는 점. 뷰의 좌표는 평면도 [x, y], 단면도·입면도 [화면 오른쪽 방향의 거리, 높이]. dir은 점만 잴 때의 방향(기본 가로). 결과의 values는 잰 값(mm).',
  argsSchema: { type: 'object', properties: { viewId: globalId, refs: refsSchema, through: point2, dir: point2, typeId: globalId }, required: ['viewId', 'refs', 'through'], additionalProperties: false },
  run(args, { tx, registry, newId }) {
    const refs = tidy(args.refs);
    const through = round2(args.through);
    const dir = checked(tx, registry, args.viewId, refs, args.dir, through);
    const type = args.typeId ? typeOf(tx, args.typeId) : tx.query().dimensionTypes()[0]!;
    const d: Dimension = { kind: 'dimension', id: newId(), viewId: args.viewId, typeId: type.id, refs, dir, through };
    tx.add(d);
    return { dimensionId: d.id, values: [...dimensionLayout(d, tx.query(), registry)!.values] };
  },
});

export const dimensionEdit = defineCommand<{ dimensionId: GlobalId; refs?: DimensionRef[]; through?: Point2; typeId?: GlobalId }, { dimensionId: GlobalId }>({
  name: 'dimension.edit',
  termKey: 'command.dimension.edit',
  description: '치수의 재는 자리(refs 전부), 치수선이 지나는 점(through), 유형을 바꾼다. 숫자는 모델에서 계산하므로 직접 고치지 않는다.',
  argsSchema: { type: 'object', properties: { dimensionId: globalId, refs: refsSchema, through: point2, typeId: globalId }, required: ['dimensionId'], minProperties: 2, additionalProperties: false },
  run(args, { tx, registry }) {
    const d = dimOf(tx, args.dimensionId);
    const through = args.through ? round2(args.through) : d.through;
    const refs = args.refs ? tidy(args.refs) : d.refs;
    tx.put({ ...d, refs, through, ...(args.refs ? { dir: checked(tx, registry, d.viewId, refs, d.dir, through) } : {}), ...(args.typeId ? { typeId: typeOf(tx, args.typeId).id } : {}) });
    return { dimensionId: d.id };
  },
});

export const dimensionDelete = defineCommand<{ dimensionId: GlobalId }, null>({
  name: 'dimension.delete',
  termKey: 'command.dimension.delete',
  description: '치수를 지운다.',
  argsSchema: { type: 'object', properties: { dimensionId: globalId }, required: ['dimensionId'], additionalProperties: false },
  run(args, { tx }) {
    tx.remove(dimOf(tx, args.dimensionId).id);
    return null;
  },
});

export interface DimensionTypeFields {
  name?: string;
  font?: string | null;
  textSize?: number;
  bold?: boolean;
  widthFactor?: number;
  tick?: DimensionType['tick'];
  decimals?: number;
  comma?: boolean;
}
const typeFields = {
  name: nonBlank,
  font: { type: ['string', 'null'], maxLength: 100, pattern: '\\S' },
  textSize: { type: 'number', minimum: 0.5, maximum: 50 },
  bold: { type: 'boolean' },
  widthFactor: { type: 'number', minimum: 0.3, maximum: 3 },
  tick: { enum: [...TICKS] },
  decimals: { type: 'integer', minimum: 0, maximum: 2 },
  comma: { type: 'boolean' },
} as const;
const TYPE_HELP = 'font = 글꼴 이름(null이면 프로그램에 든 프리텐다드), textSize = 출력했을 때의 글자 높이(mm), bold, widthFactor = 글자 폭 비율, tick = 끝 표시(slash 사선·dot 점·arrow 화살표), decimals = 소수 자리의 한도(끝의 0은 뺌), comma = 천 단위 쉼표';

function withFields(old: DimensionType, f: DimensionTypeFields): DimensionType {
  const { font, bold, comma, ...rest } = old;
  const now = { font: f.font === undefined ? font : (f.font?.trim() ?? undefined), bold: f.bold ?? bold, comma: f.comma ?? comma ?? true };
  return {
    ...rest,
    ...(f.name ? { name: f.name.trim() } : {}), ...(f.textSize ? { textSize: roundInput(f.textSize) } : {}), ...(f.widthFactor ? { widthFactor: roundInput(f.widthFactor) } : {}),
    ...(f.tick ? { tick: f.tick } : {}), ...(f.decimals === undefined ? {} : { decimals: f.decimals }),
    ...(now.font ? { font: now.font } : {}), ...(now.bold ? { bold: true as const } : {}), ...(now.comma ? {} : { comma: false as const }),
  };
}
function freeTypeName(tx: Transaction, name: string, except?: GlobalId): void {
  if (tx.query().dimensionTypes().some((x) => x.id !== except && x.name === name)) throw new CommandError('dimensionType.nameTaken', `같은 이름의 치수 유형이 있음: ${name}`);
}

export const dimensionTypeCreate = defineCommand<DimensionTypeFields & { name: string }, { typeId: GlobalId }>({
  name: 'dimensionType.create',
  termKey: 'command.dimensionType.create',
  description: `치수 유형을 만든다. 적지 않은 것은 기본값. ${TYPE_HELP}.`,
  argsSchema: { type: 'object', properties: typeFields, required: ['name'], additionalProperties: false },
  run(args, { tx, newId }) {
    const type = withFields({ kind: 'dimensionType', id: newId(), name: args.name, ...DIMENSION_DEFAULTS }, args);
    freeTypeName(tx, type.name);
    tx.add(type);
    return { typeId: type.id };
  },
});

export const dimensionTypeEdit = defineCommand<DimensionTypeFields & { typeId: GlobalId }, { typeId: GlobalId }>({
  name: 'dimensionType.edit',
  termKey: 'command.dimensionType.edit',
  description: `치수 유형을 고친다. 그 유형의 치수가 모두 바뀐다. ${TYPE_HELP}.`,
  argsSchema: { type: 'object', properties: { typeId: globalId, ...typeFields }, required: ['typeId'], minProperties: 2, additionalProperties: false },
  run(args, { tx }) {
    const type = withFields(typeOf(tx, args.typeId), args);
    freeTypeName(tx, type.name, type.id);
    tx.put(type);
    return { typeId: type.id };
  },
});

export const dimensionTypeDelete = defineCommand<{ typeId: GlobalId }, null>({
  name: 'dimensionType.delete',
  termKey: 'command.dimensionType.delete',
  description: '치수 유형을 지운다. 쓰고 있거나 하나만 남았으면 거부한다.',
  argsSchema: { type: 'object', properties: { typeId: globalId }, required: ['typeId'], additionalProperties: false },
  run(args, { tx }) {
    const type = typeOf(tx, args.typeId);
    const q = tx.query();
    const n = q.all('dimension').filter((d) => d.typeId === type.id).length;
    if (n) throw new CommandError('dimensionType.inUse', `이 유형을 쓰는 치수가 ${n}개 있음`);
    if (q.dimensionTypes().length < 2) throw new CommandError('dimensionType.last', '치수 유형은 하나는 남아 있어야 함');
    tx.remove(type.id);
    return null;
  },
});

export const dimensionCommands = [dimensionCreate, dimensionEdit, dimensionDelete, dimensionTypeCreate, dimensionTypeEdit, dimensionTypeDelete] as const;
