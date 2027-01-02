// 패밀리(문·창) 명령: 패밀리 저장·삭제, 유형, 벽에 놓기·고치기. 목록과 인자는 docs/명령.md 참조.
import { COLOR_PATTERN } from '../model/materials';
import { newFinish, newMaterial, relation } from '../model/factory';
import { stored as t } from '../i18n';
import { CLASS_OF, DEFAULT_SILL, familyFinishes, familyMaterials, familyProblem, isFamily, isFloorFamily, MAX_NEST, onFloor, nestsFamily, keepValues, onLine, valuesProblem, type FamilyElement } from '../model/family';
import type { GlobalId } from '../model/globalId';
import type { ModelQuery } from '../model/query';
import type { ParameterRegistry } from '../model/parameters';
import type { Transaction } from '../model/store';
import { FAMILY_CATEGORIES, FAMILY_DATA_TYPES, PART_ROLES, type Element, type ElementType, type Family, type FamilyDef, type FamilyForm, type FamilyLine, type FamilyNested, type FamilyRepeat, type Expr, type FamilyParam, type FamilyRing, type FamilyValues, type FamilyVoid, type ParamValue, type Point2 } from '../model/types';
import { roundInput } from '../model/units';
import { isWall, typeLayers, wallPlan, type WallElement } from '../model/wall';
import { WallJoins } from '../model/wallJoin';
import { CommandError, defineCommand, type CommandDef, type JsonSchema } from './types';

const globalId: JsonSchema = { type: 'string', pattern: '^[0-3][0-9A-Za-z_$]{21}$' };
const nonBlank: JsonSchema = { type: 'string', pattern: '\\S' };
const num: JsonSchema = { type: 'number' };
const point2: JsonSchema = { type: 'array', items: num, minItems: 2, maxItems: 2 };
const ids: JsonSchema = { type: 'array', items: globalId, minItems: 1, uniqueItems: true };
const expr: JsonSchema = { type: ['number', 'string'] };
const exprPoint: JsonSchema = { type: 'array', items: expr, minItems: 2, maxItems: 2 };
const ring: JsonSchema = {
  oneOf: [
    { type: 'object', properties: { rect: { type: 'array', items: expr, minItems: 4, maxItems: 4 } }, required: ['rect'], additionalProperties: false },
    { type: 'object', properties: { points: { type: 'array', items: { anyOf: [exprPoint, { type: 'object', properties: { repeat: expr, points: { type: 'array', items: exprPoint, minItems: 1 } }, required: ['repeat', 'points'], additionalProperties: false }] }, minItems: 3 } }, required: ['points'], additionalProperties: false },
  ],
};
const values: JsonSchema = { type: 'object', additionalProperties: { type: ['number', 'string', 'boolean', 'null'] } };
const rect4: JsonSchema = { type: 'array', items: expr, minItems: 4, maxItems: 4 };
const exprPoint3: JsonSchema = { type: 'array', items: expr, minItems: 3, maxItems: 3 };
const repeatSchema: JsonSchema = { type: 'object', properties: { count: expr, step: exprPoint3 }, required: ['count'], additionalProperties: false };
const familyParts: Record<string, JsonSchema> = {
  params: {
    type: 'array',
    items: {
      type: 'object',
      properties: { key: nonBlank, name: nonBlank, dataType: { enum: FAMILY_DATA_TYPES }, scope: { enum: ['type', 'instance'] }, value: { type: ['number', 'string', 'boolean', 'null'] }, formula: { type: 'string' } },
      required: ['key', 'name', 'dataType', 'scope', 'value'],
      additionalProperties: false,
    },
  },
  forms: {
    type: 'array',
    items: {
      type: 'object',
      properties: { id: globalId, name: nonBlank, plane: { enum: ['front', 'plan', 'side'] }, outer: ring, holes: { type: 'array', items: ring }, from: expr, to: expr, material: { type: 'string' }, finish: { type: 'string' }, part: { enum: PART_ROLES }, when: { type: 'string' }, repeat: repeatSchema, skin: { type: 'boolean' }, path: { type: 'array', items: exprPoint3, minItems: 2 } },
      required: ['name', 'plane', 'outer', 'from', 'to'],
      additionalProperties: false,
    },
  },
  voids: { type: 'array', maxItems: 3, items: { type: 'object', properties: { part: { enum: ['structure', 'interior', 'exterior'] }, rect: rect4, deep: { type: 'array', items: { type: 'object', properties: { rect: rect4, from: expr, to: expr, when: { type: 'string' } }, required: ['rect', 'from', 'to'], additionalProperties: false } } }, required: ['part', 'rect'], additionalProperties: false } },
  symbol: { type: 'array', items: { type: 'object', properties: { a: exprPoint, b: exprPoint, mid: exprPoint, when: { type: 'string' } }, required: ['a', 'b'], additionalProperties: false } },
  shared: { type: 'boolean' },
};
/** 안에 든 패밀리들. 겹 수가 정해져 있어 그만큼 펼쳐 둔다 */
const nestedSchema = (level: number): JsonSchema => ({
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: globalId, name: nonBlank, typeName: nonBlank, at: { type: 'array', items: expr, minItems: 3, maxItems: 3 }, angle: expr, handFlipped: { type: 'boolean' }, when: { type: 'string' }, repeat: repeatSchema,
      values: { type: 'object', additionalProperties: { type: ['number', 'string', 'boolean'] } },
      family: {
        type: 'object',
        properties: { name: nonBlank, category: { enum: FAMILY_CATEGORIES.filter((c) => c !== 'opening') }, sourceId: globalId, ...familyParts, ...(level < MAX_NEST ? { nested: nestedSchema(level + 1) } : {}) },
        required: ['name', 'category', 'sourceId', 'params', 'forms'],
        additionalProperties: false,
      },
    },
    required: ['name', 'family', 'typeName', 'at'],
    additionalProperties: false,
  },
});
const familySchema: JsonSchema = {
  type: 'object',
  properties: { id: globalId, sourceId: globalId, name: nonBlank, category: { enum: FAMILY_CATEGORIES }, ...familyParts, nested: nestedSchema(2) },
  required: ['name', 'category', 'params', 'forms'],
  additionalProperties: false,
};

// ───────── 도우미 ─────────
export interface FamilyInput {
  /** 있으면 그 패밀리를 바꾼다 */
  id?: GlobalId;
  sourceId?: GlobalId;
  name: string;
  category: Family['category'];
  params: readonly FamilyParam[];
  forms: readonly (Omit<FamilyForm, 'id'> & { id?: GlobalId })[];
  voids?: readonly FamilyVoid[];
  symbol?: readonly FamilyLine[];
  shared?: boolean;
  nested?: readonly NestedInput[];
}
export type NestedInput = Omit<FamilyNested, 'id' | 'handFlipped'> & { id?: GlobalId; handFlipped?: boolean };
export interface FamilySaveArgs {
  family: FamilyInput;
  types: readonly { id?: GlobalId; name: string; values?: FamilyValues }[];
  materials?: readonly { id: GlobalId; name: string; cutWeight: number; transparency?: number; color?: string }[];
  finishes?: readonly { id: GlobalId; name: string; color: string }[];
  /** materials의 id가 이 문서의 재료면 그 재료도 이 값으로 바꾼다 (패밀리 편집기에서 재료를 고쳤을 때) */
  updateMaterials?: boolean;
}

const roundE = <T extends number | string>(e: T): T => (typeof e === 'number' ? (roundInput(e) as T) : (e.trim() as T));
const roundP = (p: readonly [number | string, number | string]) => [roundE(p[0]), roundE(p[1])] as const;
const roundP3 = (p: readonly Expr[]) => p.map((e) => roundE(e)) as unknown as readonly [Expr, Expr, Expr];
const roundRepeat = (r: FamilyRepeat): FamilyRepeat => ({ count: roundE(r.count), ...(r.step?.some((e) => e !== 0) ? { step: roundP3(r.step) } : {}) });
const roundRing = (r: FamilyRing): FamilyRing => ('rect' in r ? { rect: r.rect.map((e) => roundE(e)) as unknown as [number, number, number, number] } : { points: r.points.map((p) => ('repeat' in p ? { repeat: p.repeat, points: p.points.map(roundP) } : roundP(p))) });
const roundRect = (r: FamilyVoid['rect']) => r.map((e) => roundE(e)) as unknown as FamilyVoid['rect'];
const roundVoid = (v: FamilyVoid): FamilyVoid => ({
  part: v.part, rect: roundRect(v.rect),
  ...(v.deep?.length ? { deep: v.deep.map((d) => ({ rect: roundRect(d.rect), from: roundE(d.from), to: roundE(d.to), ...(d.when?.trim() ? { when: d.when.trim() } : {}) })) } : {}),
});
const roundValues = (f: Pick<Family, 'params'>, v: FamilyValues): FamilyValues =>
  Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'number' && f.params.find((p) => p.key === k)?.dataType === 'length' ? roundInput(x) : x]));

const familyOf = (tx: Transaction, id: GlobalId): Family => {
  const f = tx.get(id, 'family');
  if (!f) throw new CommandError('family.notFound', `없는 패밀리: ${id}`);
  return f;
};
function familyTypeOf(tx: Transaction, id: GlobalId): { type: ElementType; family: Family } {
  const type = tx.get(id, 'type');
  if (!type?.family) throw new CommandError('familyType.notFound', `없는 문·창 유형: ${id}`);
  return { type, family: familyOf(tx, type.family) };
}
const checkValues = (f: Family, v: FamilyValues, scope: 'type' | 'instance') => {
  const bad = valuesProblem(f, v, scope);
  if (bad) throw new CommandError('family.values', bad);
};
const typeNameFree = (q: ModelQuery, f: Family, name: string, except?: GlobalId) => {
  if (q.familyTypes(f.id).some((x) => x.id !== except && x.name === name)) throw new CommandError('type.nameTaken', `같은 이름의 유형이 있음: ${name}`);
};

// ───────── 패밀리 ─────────
export const familySave = defineCommand<FamilySaveArgs, { familyId: GlobalId; typeIds: GlobalId[] }>({
  name: 'family.save',
  termKey: 'command.family.save',
  description:
    '패밀리(문·창·개구부, 또는 바닥 위에 놓는 것)와 그 유형들을 한 번에 저장한다. family.id가 있으면 그 패밀리를 통째로 바꾸고(놓은 문·창이 따라 바뀐다), 없으면 새로 만든다. 패밀리 편집기의 [완료]와 패밀리 파일 불러오기가 쓴다. '
    + 'params: { key 수식에서 쓰는 이름, name 화면 이름, dataType length·number·boolean·text·material·finish(마감색 id, null = 재료의 기본색), scope type(유형마다)·instance(놓은 것마다), value 기본값, formula? }. 길이 파라미터 W(폭)와 H(높이)는 꼭 있어야 하고 벽을 뚫는 크기가 된다. '
    + '좌표계: 원점 = 개구부 아래 가운데, x = 폭 방향, y = 실외 쪽이 +(0 = 벽 구조의 중심), z = 위. forms는 단면을 밀어낸 솔리드: plane front는 단면 (x,z)를 y로, plan은 (x,y)를 z로, side는 (y,z)를 x로 from → to. outer·holes는 {rect:[왼쪽,아래,오른쪽,위]} 또는 {points:[[..],..]}. 점 자리에 {repeat 개수, points}를 넣으면 그 점들을 i = 0부터 되풀이한다(계단의 단). material은 재료 파라미터의 key, finish는 마감색 파라미터의 key, when은 보이는 조건. '
    + '숫자 자리에는 수식을 쓸 수 있다: "W/2 - frame", "if(W > 1500, 60, 40)". 함수 min max abs sqrt floor ceil round sin cos tan if, 연산 and or not. 벽의 면은 wallOut·wallIn(실외면·실내면), coreOut·coreIn(구조)으로 쓴다. voids는 벽의 구조(structure)·내부마감(interior)·외부마감(exterior)을 따로 뚫는 크기 {part, rect:[왼쪽,아래,오른쪽,위]}이고, 없는 것은 W × H로 뚫는다. voids[].deep [{rect, from, to, when?}]은 두께 방향의 일부만 더 크게 뚫는다. skin은 벽의 겉 마감 두께(없으면 0), forms[].skin이 true면 재료와 마감색을 그 겉 마감에서 가져온다(치장벽돌이나 스타코가 감아 들어올 때). jointIn·jointOut은 안팎 측면 마감이 만날 수 있는 범위, hasCore는 구조가 있는 벽인가. symbol은 평면에 그리는 선(문 열림), mid가 있으면 호. '
    + 'nested는 안에 든 패밀리: { name, family 넣을 패밀리의 복사본(name·category·sourceId 원본 id·params·forms·…, 고른 유형의 값은 params의 value에), typeName, at [가로, 안팎, 높이], values 안의 key → 바깥 파라미터로 쓴 수식(재료와 마감색은 바깥 파라미터의 key), angle 돌린 각도(도, 바닥 위에 놓는 것만), handFlipped, when }. 세 겹까지이고 벽은 바깥 패밀리만 뚫는다. shared가 true면 다른 패밀리 안에서도 따로 센다. '
    + 'category가 furniture(가구)·sanitary(위생기구)·stair(계단)·railing(난간)·generic(일반)이면 벽에 붙지 않고 바닥 위에 놓는다: 원점 = 바닥 가운데, 앞 = -y, voids 없음. 수식에서 levelH는 층 높이(이 레벨에서 다음 레벨까지). '
    + 'repeat { count, step [가로, 앞뒤, 높이] }는 형상이나 안에 든 패밀리를 되풀이한다. 수식의 i는 몇 번째인지(0부터). path [[가로, 앞뒤, 높이], ..]를 주면 단면(가로 = 나아가는 쪽의 오른쪽, 세로 = 위, 원점 = 경로)을 그 점들을 따라 민다(손잡이). '
    + 'types의 id는 이미 있는 유형(뺀 유형은 지우고, 쓰고 있으면 거부). materials는 다른 파일에서 온 재료: 같은 이름이 있으면 그것을 쓰고 없으면 만든다. finishes(마감색)도 같다. updateMaterials가 true면 id가 같은 재료와 마감색의 내용도 바꾼다.',
  argsSchema: {
    type: 'object',
    properties: {
      family: familySchema,
      types: { type: 'array', minItems: 1, items: { type: 'object', properties: { id: globalId, name: nonBlank, values }, required: ['name'], additionalProperties: false } },
      materials: { type: 'array', items: { type: 'object', properties: { id: globalId, name: nonBlank, cutWeight: { type: 'number', exclusiveMinimum: 0 }, transparency: { type: 'number', minimum: 0, maximum: 100 }, color: { type: 'string', pattern: COLOR_PATTERN } }, required: ['id', 'name', 'cutWeight'], additionalProperties: false } },
      finishes: { type: 'array', items: { type: 'object', properties: { id: globalId, name: nonBlank, color: { type: 'string', pattern: COLOR_PATTERN } }, required: ['id', 'name', 'color'], additionalProperties: false } },
      updateMaterials: { type: 'boolean' },
    },
    required: ['family', 'types'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    const q = tx.query();
    const input = args.family;
    const old = input.id ? familyOf(tx, input.id) : undefined;
    if (old && old.category !== input.category) throw new CommandError('family.category', '이미 있는 패밀리의 문·창 구분은 바꿀 수 없음');
    // 재료: 이름으로 맞춘다
    const swap = new Map<string, GlobalId>();
    const known = new Map(q.materials().map((m) => [m.name, m.id]));
    const used = new Set([...familyMaterials(input), ...args.types.flatMap((x) => familyMaterials(input, x.values))]);
    for (const m of args.materials ?? []) {
      const name = m.name.trim();
      const mine = args.updateMaterials ? q.get(m.id, 'material') : undefined;
      if (mine) {
        // 편집기가 넘기지 않는 것(표면 무늬, 해치)은 그대로 둔다
        const next = { ...newMaterial({ ...m, name, surface: mine.surface, hatch: mine.hatch ?? null }, () => mine.id) };
        if (next.name !== mine.name && known.has(next.name)) throw new CommandError('material.nameTaken', `같은 이름의 재료가 있음: ${name}`);
        tx.put(next);
        continue;
      }
      if (!used.has(m.id)) continue;
      if (!known.has(name)) {
        const made = newMaterial({ name, cutWeight: m.cutWeight, transparency: m.transparency, color: m.color }, newId);
        tx.add(made);
        known.set(name, made.id);
      }
      swap.set(m.id, known.get(name)!);
    }
    const colors = new Map(q.finishes().map((f) => [f.name, f.id]));
    const usedColors = new Set([...familyFinishes(input), ...args.types.flatMap((x) => familyFinishes(input, x.values))]);
    for (const f of args.finishes ?? []) {
      const name = f.name.trim();
      const mine = args.updateMaterials ? q.get(f.id, 'finish') : undefined;
      if (mine) {
        if (name !== mine.name && colors.has(name)) throw new CommandError('finish.nameTaken', `같은 이름의 마감색이 있음: ${name}`);
        tx.put(newFinish(f, () => mine.id));
        continue;
      }
      if (!usedColors.has(f.id)) continue;
      if (!colors.has(name)) {
        const made = newFinish(f, newId);
        tx.add(made);
        colors.set(name, made.id);
      }
      swap.set(f.id, colors.get(name)!);
    }
    const mat = (p: FamilyParam | undefined, v: ParamValue): ParamValue => ((p?.dataType === 'material' || p?.dataType === 'finish') && typeof v === 'string' ? (swap.get(v) ?? v) : v);
    /** 내용을 다듬는다: 반올림, 빈칸, 재료 바꿔 끼우기. 안에 든 패밀리까지 */
    const clean = (d: Pick<FamilyInput, 'params' | 'forms' | 'voids' | 'symbol' | 'nested' | 'shared'>): Omit<FamilyDef, 'category'> => {
      const params = d.params.map((p): FamilyParam => {
        const { formula, ...rest } = p;
        return { ...rest, key: p.key.trim(), name: p.name.trim(), value: p.dataType === 'length' && typeof p.value === 'number' ? roundInput(p.value) : mat(p, p.value), ...(formula?.trim() ? { formula: formula.trim() } : {}) };
      });
      const forms = d.forms.map((f): FamilyForm => {
        const { holes, material, finish, when, part, repeat, path, skin, ...rest } = f;
        return {
          ...rest, id: f.id ?? newId(), name: f.name.trim(), outer: roundRing(f.outer), from: roundE(f.from), to: roundE(f.to),
          ...(holes?.length ? { holes: holes.map(roundRing) } : {}), ...(material ? { material } : {}), ...(finish ? { finish } : {}), ...(part && part !== 'none' ? { part } : {}), ...(when?.trim() ? { when: when.trim() } : {}), ...(repeat ? { repeat: roundRepeat(repeat) } : {}), ...(skin ? { skin: true as const } : {}), ...(path ? { path: path.map(roundP3) } : {}),
        };
      });
      const symbol = (d.symbol ?? []).map((l): FamilyLine => ({ a: roundP(l.a), b: roundP(l.b), ...(l.mid ? { mid: roundP(l.mid) } : {}), ...(l.when?.trim() ? { when: l.when.trim() } : {}) }));
      const nested = (d.nested ?? []).map((n): FamilyNested => {
        const { handFlipped, when, repeat, angle, values: given, ...rest } = n;
        const own = Object.fromEntries(Object.entries(given ?? {}).map(([k, v]) => [k, typeof v === 'boolean' ? v : roundE(v)]).filter(([, v]) => v !== ''));
        const { name, category, sourceId } = n.family;
        return {
          ...rest, id: n.id ?? newId(), name: n.name.trim(), at: n.at.map((e) => roundE(e)) as unknown as FamilyNested['at'], family: { name, category, sourceId, ...clean(n.family) },
          ...(angle === undefined || angle === 0 || angle === '' ? {} : { angle: typeof angle === 'number' ? angle : angle.trim() }), ...(handFlipped ? { handFlipped: true } : {}), ...(Object.keys(own).length ? { values: own } : {}), ...(when?.trim() ? { when: when.trim() } : {}), ...(repeat ? { repeat: roundRepeat(repeat) } : {}),
        };
      });
      return { params, forms, ...(d.voids?.length ? { voids: d.voids.map(roundVoid) } : {}), ...(symbol.length ? { symbol } : {}), ...(d.shared ? { shared: true } : {}), ...(nested.length ? { nested } : {}) };
    };
    const sourceId = input.sourceId ?? old?.sourceId;
    const family: Family = { kind: 'family', id: old?.id ?? newId(), name: input.name.trim(), category: input.category, ...(sourceId ? { sourceId } : {}), ...clean(input) };
    const { params } = family;
    const bad = familyProblem(family);
    if (bad) throw new CommandError('family.invalid', bad);
    if (nestsFamily(family, [family.id, family.sourceId])) throw new CommandError('family.self', '패밀리 안에 자기 자신을 넣을 수 없음');
    if (q.families(family.category).some((f) => f.id !== family.id && f.name === family.name)) throw new CommandError('family.nameTaken', `같은 이름의 패밀리가 있음: ${family.name}`);
    if (old) tx.put(family);
    else tx.add(family);
    // 유형
    const before = new Map(old ? q.familyTypes(old.id).map((x) => [x.id, x]) : []);
    const names = new Set<string>();
    const typeIds = args.types.map((x) => {
      const name = x.name.trim();
      if (names.has(name)) throw new CommandError('type.nameTaken', `같은 이름의 유형이 있음: ${name}`);
      names.add(name);
      const was = x.id ? before.get(x.id) : undefined;
      if (x.id && !was) throw new CommandError('familyType.notFound', `이 패밀리의 유형이 아님: ${x.id}`);
      const v = roundValues(family, Object.fromEntries(Object.entries(x.values ?? {}).map(([k, y]) => [k, mat(params.find((p) => p.key === k), y)])));
      checkValues(family, v, 'type');
      if (was) {
        before.delete(was.id);
        tx.put({ ...was, name, values: v });
        return was.id;
      }
      const type: ElementType = { kind: 'type', ifcClass: `${CLASS_OF[family.category]}Type`, id: newId(), name, family: family.id, values: v, params: {} };
      tx.add(type);
      return type.id;
    });
    for (const gone of before.values()) {
      const n = q.instancesOf(gone.id).length;
      if (n) throw new CommandError('familyType.inUse', `유형 ${gone.name}을 쓰는 문·창이 ${n}개 있음`);
      tx.remove(gone.id);
    }
    // 없어지거나 자료형이 바뀐 인스턴스 파라미터의 값은 버린다
    if (old) for (const type of typeIds) for (const el of q.instancesOf(type)) if (isFamily(el) && el.recipe.values) tx.put(withValues(el, keepValues(family, el.recipe.values, 'instance')));
    return { familyId: family.id, typeIds };
  },
});

export const familyDelete = defineCommand<{ familyId: GlobalId }, null>({
  name: 'family.delete',
  termKey: 'command.family.delete',
  description: '패밀리와 그 유형들을 지운다. 놓은 문·창이 있으면 거부한다.',
  argsSchema: { type: 'object', properties: { familyId: globalId }, required: ['familyId'], additionalProperties: false },
  run(args, { tx }) {
    const f = familyOf(tx, args.familyId);
    const q = tx.query();
    const types = q.familyTypes(f.id);
    const n = types.reduce((k, x) => k + q.instancesOf(x.id).length, 0);
    if (n) throw new CommandError('family.inUse', `이 패밀리의 문·창이 ${n}개 있음`);
    for (const x of types) tx.remove(x.id, { withRelations: true });
    tx.remove(f.id);
    return null;
  },
});

export const familyTypeCreate = defineCommand<{ familyId: GlobalId; name: string; values?: FamilyValues }, { typeId: GlobalId }>({
  name: 'familyType.create',
  termKey: 'command.familyType.create',
  description: '문·창 패밀리에 유형을 더한다. values는 유형 파라미터의 key → 값(예: { "W": 1500, "H": 1200 }). 넣지 않은 것은 패밀리의 기본값.',
  argsSchema: { type: 'object', properties: { familyId: globalId, name: nonBlank, values }, required: ['familyId', 'name'], additionalProperties: false },
  run(args, { tx, newId }) {
    const f = familyOf(tx, args.familyId);
    const name = args.name.trim();
    typeNameFree(tx.query(), f, name);
    const v = roundValues(f, args.values ?? {});
    checkValues(f, v, 'type');
    const type: ElementType = { kind: 'type', ifcClass: `${CLASS_OF[f.category]}Type`, id: newId(), name, family: f.id, values: v, params: {} };
    tx.add(type);
    return { typeId: type.id };
  },
});

export const familyTypeEdit = defineCommand<{ typeId: GlobalId; name?: string; values?: FamilyValues }, null>({
  name: 'familyType.edit',
  termKey: 'command.familyType.edit',
  description: '문·창 유형의 이름이나 값을 바꾼다. values에 넣은 것만 바뀐다. 그 유형의 문·창이 모두 함께 바뀐다.',
  argsSchema: { type: 'object', properties: { typeId: globalId, name: nonBlank, values }, required: ['typeId'], minProperties: 2, additionalProperties: false },
  run(args, { tx }) {
    const { type, family } = familyTypeOf(tx, args.typeId);
    const name = args.name?.trim() ?? type.name;
    typeNameFree(tx.query(), family, name, type.id);
    const v = { ...type.values, ...roundValues(family, args.values ?? {}) };
    checkValues(family, v, 'type');
    tx.put({ ...type, name, values: v });
    return null;
  },
});

export const familyTypeDelete = defineCommand<{ typeId: GlobalId }, null>({
  name: 'familyType.delete',
  termKey: 'command.familyType.delete',
  description: '문·창 유형을 지운다. 놓은 문·창이 있거나 패밀리의 마지막 유형이면 거부한다.',
  argsSchema: { type: 'object', properties: { typeId: globalId }, required: ['typeId'], additionalProperties: false },
  run(args, { tx }) {
    const { type, family } = familyTypeOf(tx, args.typeId);
    const q = tx.query();
    const n = q.instancesOf(type.id).length;
    if (n) throw new CommandError('familyType.inUse', `이 유형의 문·창이 ${n}개 있음`);
    if (q.familyTypes(family.id).length <= 1) throw new CommandError('familyType.last', '패밀리의 마지막 유형은 지울 수 없음');
    tx.remove(type.id, { withRelations: true });
    return null;
  },
});

// ───────── 벽에 놓기 ─────────
function withValues(el: FamilyElement, v: FamilyValues): Element {
  const { values: _old, ...recipe } = el.recipe;
  return { ...el, recipe: { ...recipe, ...(Object.keys(v).length ? { values: v } : {}) } };
}
const roundAt = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
const onWall = (wall: WallElement, q: ModelQuery, registry: ParameterRegistry, at: Point2): Point2 => roundAt(onLine(wallPlan(wall, q, registry).line, at).at);

/** 문·창이 붙을 벽. 익스플로드한 벽은 구조 조각에 (마감을 지워도 남게) */
function hostOf(q: ModelQuery, registry: ParameterRegistry, id: GlobalId): WallElement {
  const wall = q.get(id, 'element');
  if (!isWall(wall)) throw new CommandError('opening.notWall', `벽이 아님: ${id}`);
  const solid = (w: WallElement) => typeLayers(q.typeOf(w.id)).some((l) => l.part === 'structure');
  if (solid(wall)) return wall;
  const pieces = WallJoins.of(q, registry).mates(id).map((m) => q.get(m.id, 'element')).filter((e): e is WallElement => isWall(e));
  return pieces.find(solid) ?? wall;
}

/** 벽 요소가 없는 곳의 자리: angle = 실외 쪽의 방향(도), thickness = 벽 두께 */
export interface FreeWall {
  angle: number;
  thickness: number;
}
const freeWall: JsonSchema = { type: 'object', properties: { angle: num, thickness: { type: 'number', minimum: 1 } }, required: ['angle', 'thickness'], additionalProperties: false };
const roundFree = (f: FreeWall): FreeWall => ({ angle: ((f.angle % 360) + 360) % 360, thickness: roundInput(f.thickness) });

export interface OpeningPlaceArgs {
  /** 붙을 벽. 없으면 free와 levelId가 있어야 한다 */
  hostId?: GlobalId;
  free?: FreeWall;
  typeId: GlobalId;
  at: Point2;
  /** 레벨에서 문·창 아래까지 (기본 창 900, 문 0) */
  sill?: number;
  /** 빼면 벽의 레벨 */
  levelId?: GlobalId;
  faceFlipped?: boolean;
  /** 개구부의 옆면 막기 (기본 켬) */
  lining?: boolean;
  handFlipped?: boolean;
  values?: FamilyValues;
  name?: string;
}

export const openingPlace = defineCommand<OpeningPlaceArgs, { elementId: GlobalId }>({
  name: 'opening.place',
  termKey: 'command.opening.place',
  description:
    '벽(hostId)에 문이나 창, 또는 구멍만 있는 개구부(문 없는 통로)를 놓는다. 벽은 저절로 뚫리고, 벽을 옮기거나 지우면 함께 움직이거나 지워진다. at은 폭의 가운데 [x, y](벽 선에 가장 가까운 자리로 맞춘다), sill은 레벨에서 아래까지의 높이(기본 창 900, 문 0). 크기는 유형(typeId, 패밀리의 유형)이 정한다. faceFlipped는 안팎, handFlipped는 좌우를 뒤집는다. values는 인스턴스 파라미터. 폭이 벽의 끝을 벗어나면 거부한다. lining(개구부만, 기본 true)은 개구부의 옆면을 벽의 내부마감 가운데 가장 얇은 재료로 막는다. 유형의 폭과 높이는 막고 남은 크기. '
    + '벽 요소가 없는 곳(모델 인플레이스로 만든 벽에 직접 뚫은 자리 등)에는 hostId 대신 free { angle 실외 쪽의 방향(도, +X에서 반시계), thickness 벽 두께 }와 levelId를 준다. 이때 at은 두께의 가운데이고 아무것도 뚫지 않는다.',
  argsSchema: {
    type: 'object',
    properties: { hostId: globalId, free: freeWall, typeId: globalId, at: point2, sill: num, levelId: globalId, faceFlipped: { type: 'boolean' }, handFlipped: { type: 'boolean' }, lining: { type: 'boolean' }, values, name: nonBlank },
    required: ['typeId', 'at'],
    additionalProperties: false,
  },
  run(args, { tx, registry, newId }) {
    const { type, family } = familyTypeOf(tx, args.typeId);
    const q = tx.query();
    if (onFloor(family.category)) throw new CommandError('opening.category', '바닥 위에 놓는 패밀리는 component.place로');
    if (!args.hostId === !args.free) throw new CommandError('opening.where', 'hostId(붙을 벽)와 free(벽 요소가 없는 자리) 가운데 하나를 주어야 함');
    if (family.category === 'opening' && !args.hostId) throw new CommandError('opening.needsWall', '개구부는 벽에만 둘 수 있음 (뚫을 벽이 없음)');
    if (args.lining && family.category !== 'opening') throw new CommandError('opening.lining', '옆면 막기는 개구부에만 (문·창은 패밀리의 측면 마감으로)');
    const lining = family.category === 'opening' && args.lining !== false;
    const wall = args.hostId ? hostOf(q, registry, args.hostId) : null;
    const levelId = args.levelId ?? (wall ? q.levelOf(wall.id)?.id : undefined);
    if (!levelId || !tx.get(levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${levelId}`);
    const v = roundValues(family, args.values ?? {});
    checkValues(family, v, 'instance');
    const sill = roundInput(args.sill ?? DEFAULT_SILL[family.category]);
    const el: Element = {
      kind: 'element', ifcClass: CLASS_OF[family.category], id: newId(), name: args.name?.trim() ?? t(`element.${family.category}`),
      recipe: { kind: 'family', at: wall ? onWall(wall, q, registry, args.at) : roundAt(args.at), ...(wall ? {} : { free: roundFree(args.free!) }), ...(args.faceFlipped ? { faceFlipped: true as const } : {}), ...(args.handFlipped ? { handFlipped: true as const } : {}), ...(lining ? { lining: true as const } : {}), ...(Object.keys(v).length ? { values: v } : {}) },
      params: sill ? { baseOffset: sill } : {},
    };
    tx.add(el, relation('contains', levelId, el.id, newId), relation('definesByType', type.id, el.id, newId), ...(wall ? [relation('hosts', wall.id, el.id, newId)] : []));
    return { elementId: el.id };
  },
});

export interface OpeningEditArgs {
  elementId: GlobalId;
  at?: Point2;
  hostId?: GlobalId;
  /** 벽에서 떼어 벽 요소가 없는 자리로, 또는 그 자리의 방향과 두께 */
  free?: FreeWall;
  sill?: number;
  faceFlipped?: boolean;
  handFlipped?: boolean;
  /** 벽의 두께 방향으로 옮긴 거리 (실외 쪽이 +) */
  shift?: number;
  /** 벽을 뚫지 않음 */
  noCut?: boolean;
  /** 개구부의 옆면 막기 */
  lining?: boolean;
  values?: FamilyValues;
}

export const openingEdit = defineCommand<OpeningEditArgs, { elementId: GlobalId }>({
  name: 'opening.edit',
  termKey: 'command.opening.edit',
  description: '벽에 놓은 문·창의 자리(at), 붙은 벽(hostId, 또는 벽 없이 free), 씰 높이(sill), 안팎(faceFlipped)·좌우(handFlipped) 뒤집기, 두께 방향으로 옮긴 거리(shift, 실외 쪽이 +), 벽을 뚫지 않음(noCut, 다른 문·창이 뚫은 자리에 끼울 때), 개구부의 옆면 막기(lining), 인스턴스 파라미터(values, 넣은 것만)를 바꾼다. 크기와 재료는 유형에서(familyType.edit).',
  argsSchema: {
    type: 'object',
    properties: { elementId: globalId, at: point2, hostId: globalId, free: freeWall, sill: num, faceFlipped: { type: 'boolean' }, handFlipped: { type: 'boolean' }, shift: num, noCut: { type: 'boolean' }, lining: { type: 'boolean' }, values },
    required: ['elementId'],
    minProperties: 2,
    additionalProperties: false,
  },
  run(args, { tx, registry, newId }) {
    const el = tx.get(args.elementId, 'element');
    if (!isFamily(el)) throw new CommandError('opening.notOpening', `문·창이 아님: ${args.elementId}`);
    const q = tx.query();
    const family = familyTypeOf(tx, q.typeOf(el.id)!.id).family;
    if (onFloor(family.category)) throw new CommandError('opening.category', '바닥 위에 놓은 패밀리는 component.edit로');
    const link = q.all('relation').find((r) => r.relType === 'hosts' && r.related === el.id);
    if (args.hostId && args.free) throw new CommandError('opening.where', 'hostId와 free는 함께 쓰지 않음');
    if (family.category === 'opening' && args.free) throw new CommandError('opening.needsWall', '개구부는 벽에만 둘 수 있음 (뚫을 벽이 없음)');
    const hostId = args.hostId ?? (args.free ? undefined : link?.relating);
    const wall = hostId ? hostOf(q, registry, hostId) : null;
    const free = wall ? undefined : args.free ? roundFree(args.free) : el.recipe.free;
    if (wall?.id !== link?.relating) {
      if (link) tx.remove(link.id);
      if (wall) tx.add(relation('hosts', wall.id, el.id, newId));
    }
    const { faceFlipped: f0, handFlipped: h0, values: v0, at: at0 } = el.recipe;
    const [face, hand] = [args.faceFlipped ?? f0, args.handFlipped ?? h0];
    const shift = args.shift === undefined ? el.recipe.shift : roundInput(args.shift);
    const noCut = args.noCut ?? el.recipe.noCut;
    if (family.category === 'opening' && (shift || noCut)) throw new CommandError('opening.mustCut', '개구부는 벽을 뚫어야 함');
    const lining = args.lining ?? el.recipe.lining;
    if (lining && family.category !== 'opening') throw new CommandError('opening.lining', '옆면 막기는 개구부에만 (문·창은 패밀리의 측면 마감으로)');
    const v = { ...v0, ...roundValues(family, args.values ?? {}) };
    checkValues(family, v, 'instance');
    const { baseOffset, ...params } = el.params;
    const sill = args.sill === undefined ? baseOffset : roundInput(args.sill);
    tx.put({
      ...el,
      recipe: { kind: 'family', at: wall ? onWall(wall, q, registry, args.at ?? at0) : roundAt(args.at ?? at0), ...(free ? { free } : {}), ...(face ? { faceFlipped: true as const } : {}), ...(hand ? { handFlipped: true as const } : {}), ...(shift ? { shift } : {}), ...(noCut ? { noCut: true as const } : {}), ...(lining ? { lining: true as const } : {}), ...(Object.keys(v).length ? { values: v } : {}) },
      params: sill ? { ...params, baseOffset: sill } : params,
    });
    return { elementId: el.id };
  },
});

export const openingSetType = defineCommand<{ ids: GlobalId[]; typeId: GlobalId }, { elementIds: GlobalId[] }>({
  name: 'opening.setType',
  termKey: 'command.opening.setType',
  description: '문·창들의 유형을 바꾼다. 바닥 위에 놓은 패밀리에도 쓴다. 다른 패밀리의 유형이어도 되지만 문은 문끼리, 가구는 가구끼리. 새 패밀리에 없는 인스턴스 파라미터의 값은 버린다.',
  argsSchema: { type: 'object', properties: { ids, typeId: globalId }, required: ['ids', 'typeId'], additionalProperties: false },
  run(args, { tx, newId }) {
    const { type, family } = familyTypeOf(tx, args.typeId);
    const list = new Set(args.ids);
    for (const id of list) {
      const el = tx.get(id, 'element');
      if (!isFamily(el)) throw new CommandError('opening.notOpening', `문·창이 아님: ${id}`);
      if (el.ifcClass !== CLASS_OF[family.category]) throw new CommandError('opening.category', '같은 분류(문은 문, 창은 창, 가구는 가구 …)의 유형으로만 바꿀 수 있음');
      if (el.recipe.values) tx.put(withValues(el, keepValues(family, el.recipe.values, 'instance')));
    }
    for (const r of tx.query().all('relation')) if (r.relType === 'definesByType' && list.has(r.related)) tx.remove(r.id);
    for (const id of list) tx.add(relation('definesByType', type.id, id, newId));
    return { elementIds: args.ids };
  },
});

/** 고른 요소에, 고른 벽에 붙은 문·창을 더한다 (옮기기·복사·지우기·레벨 바꾸기에서 함께 간다) */
export function withHosted(tx: Transaction, list: readonly GlobalId[]): GlobalId[] {
  const q = tx.query();
  return [...new Set([...list, ...list.flatMap((id) => q.relatedOf('hosts', id))])];
}

// ───────── 구성요소: 바닥 위에 놓는 패밀리 ─────────
const roundAngle = (a: number): number => Math.round((((a % 360) + 360) % 360) * 1e6) / 1e6 % 360;

export interface ComponentPlaceArgs {
  typeId: GlobalId;
  levelId: GlobalId;
  at: Point2;
  /** 돌아간 각도 (도, 반시계) */
  angle?: number;
  /** 레벨에서 띄우는 높이 */
  offset?: number;
  handFlipped?: boolean;
  values?: FamilyValues;
  name?: string;
}

export const componentPlace = defineCommand<ComponentPlaceArgs, { elementId: GlobalId }>({
  name: 'component.place',
  termKey: 'command.component.place',
  description:
    '바닥 위에 놓는 패밀리(가구·위생기구·계단·난간·일반)를 놓는다. typeId는 패밀리의 유형, at은 패밀리의 원점 [x, y](보통 바닥 가운데), angle은 돌아간 각도(도, +X에서 반시계, 기본 0이면 앞이 -Y), offset은 레벨에서 띄우는 높이(기본 0), handFlipped는 좌우 뒤집기, values는 인스턴스 파라미터(난간의 길이 W 등). 바닥이나 벽에 붙지 않으므로 그것들이 움직여도 따라가지 않는다.',
  argsSchema: {
    type: 'object',
    properties: { typeId: globalId, levelId: globalId, at: point2, angle: num, offset: num, handFlipped: { type: 'boolean' }, values, name: nonBlank },
    required: ['typeId', 'levelId', 'at'],
    additionalProperties: false,
  },
  run(args, { tx, newId }) {
    const { type, family } = familyTypeOf(tx, args.typeId);
    if (!onFloor(family.category)) throw new CommandError('component.category', '문·창·개구부는 opening.place로');
    if (!tx.get(args.levelId, 'level')) throw new CommandError('level.notFound', `없는 레벨: ${args.levelId}`);
    const v = roundValues(family, args.values ?? {});
    checkValues(family, v, 'instance');
    const angle = roundAngle(args.angle ?? 0);
    const offset = roundInput(args.offset ?? 0);
    const el: Element = {
      kind: 'element', ifcClass: CLASS_OF[family.category], id: newId(), name: args.name?.trim() ?? family.name,
      recipe: { kind: 'family', at: roundAt(args.at), ...(angle ? { angle } : {}), ...(args.handFlipped ? { handFlipped: true as const } : {}), ...(Object.keys(v).length ? { values: v } : {}) },
      params: offset ? { baseOffset: offset } : {},
    };
    tx.add(el, relation('contains', args.levelId, el.id, newId), relation('definesByType', type.id, el.id, newId));
    return { elementId: el.id };
  },
});

export interface ComponentEditArgs {
  elementId: GlobalId;
  at?: Point2;
  angle?: number;
  offset?: number;
  handFlipped?: boolean;
  values?: FamilyValues;
}

export const componentEdit = defineCommand<ComponentEditArgs, { elementId: GlobalId }>({
  name: 'component.edit',
  termKey: 'command.component.edit',
  description: '바닥 위에 놓은 패밀리의 자리(at), 각도(angle, 도), 레벨에서 띄운 높이(offset), 좌우 뒤집기(handFlipped), 인스턴스 파라미터(values, 넣은 것만)를 바꾼다. 크기와 재료는 유형에서(familyType.edit).',
  argsSchema: {
    type: 'object',
    properties: { elementId: globalId, at: point2, angle: num, offset: num, handFlipped: { type: 'boolean' }, values },
    required: ['elementId'],
    minProperties: 2,
    additionalProperties: false,
  },
  run(args, { tx }) {
    const el = tx.get(args.elementId, 'element');
    if (!isFamily(el) || !isFloorFamily(el)) throw new CommandError('component.notComponent', `바닥 위에 놓은 패밀리가 아님: ${args.elementId}`);
    const { family } = familyTypeOf(tx, tx.query().typeOf(el.id)!.id);
    const v = { ...el.recipe.values, ...roundValues(family, args.values ?? {}) };
    checkValues(family, v, 'instance');
    const angle = args.angle === undefined ? el.recipe.angle : roundAngle(args.angle);
    const hand = args.handFlipped ?? el.recipe.handFlipped;
    const { baseOffset, ...params } = el.params;
    const offset = args.offset === undefined ? baseOffset : roundInput(args.offset);
    tx.put({
      ...el,
      recipe: { kind: 'family', at: args.at ? roundAt(args.at) : el.recipe.at, ...(angle ? { angle } : {}), ...(hand ? { handFlipped: true as const } : {}), ...(Object.keys(v).length ? { values: v } : {}) },
      params: offset ? { ...params, baseOffset: offset } : params,
    });
    return { elementId: el.id };
  },
});

export const FAMILY_COMMANDS: readonly CommandDef<any, any>[] = [familySave, familyDelete, familyTypeCreate, familyTypeEdit, familyTypeDelete, openingPlace, openingEdit, openingSetType, componentPlace, componentEdit];
