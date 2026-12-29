// 문·창 속성창: 놓는 중의 설정, 고른 문·창, 여러 개. 크기·재료는 유형의 값이다 (레빗의 유형 특성).
import { t, tf, tWithIfc, shown } from '../../i18n';
import { FamilyError, Families, type FamilyElement } from '../../model/family';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { FLOOR_CATEGORIES, type WALL_CATEGORIES } from '../../model/types';
import type { ElementType, Family, FamilyCategory, FamilyParam, FamilyValues, ParamValue } from '../../model/types';
import { h } from '../dom';
import { fmtS } from '../format';
import { checkbox, finishSelect, help, levelSelect, materialSelect, numberInput, ro, row, sec, textInput, type PropsActions } from '../propsPanel';

export type WallCategory = (typeof WALL_CATEGORIES)[number];

export interface OpeningActions {
  setType(ids: GlobalId[], typeId: GlobalId): void;
  /** 유형의 값 (그 유형의 문·창이 모두 바뀐다) */
  setTypeValue(typeId: GlobalId, key: string, v: ParamValue): void;
  newType(typeId: GlobalId, ids: GlobalId[]): void;
  edit(id: GlobalId, change: { sill?: number; faceFlipped?: boolean; handFlipped?: boolean; shift?: number; noCut?: boolean; lining?: boolean; values?: FamilyValues; free?: { angle: number; thickness: number } }): void;
  editFamily(familyId: GlobalId, typeId: GlobalId): void;
  editComponent(id: GlobalId, change: { angle?: number; offset?: number; handFlipped?: boolean; values?: FamilyValues }): void;
}

/** 유형 고르기: 패밀리마다 묶어서 */
export function openingTypeSelect(q: ModelQuery, category: FamilyCategory, value: GlobalId | null, onChange: (id: GlobalId) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-opening-type' });
  if (!value) el.append(h('option', { value: '', text: t('part.mixed'), selected: true, disabled: true }));
  for (const f of q.families(category)) el.append(h('optgroup', { label: f.name }, ...q.familyTypes(f.id).map((x) => h('option', { value: x.id, text: x.name, selected: x.id === value }))));
  el.addEventListener('change', () => (el.blur(), onChange(el.value as GlobalId)));
  return el;
}

const button = (text: string, id: string, run: () => void) => {
  const b = h('button', { class: 'lv-add', 'data-testid': id, text });
  b.addEventListener('click', run);
  return b;
};

/** 파라미터 하나의 입력줄. 수식이 정하는 값은 읽기만 */
export function valueRow(p: FamilyParam, v: ParamValue, q: ModelQuery, act: Pick<PropsActions, 'toast'>, set: (v: ParamValue) => void): HTMLElement {
  const id = `prop-fv-${p.key}`;
  const label = p.dataType === 'length' ? `${shown(p.name)} (mm)` : p.name;
  if (p.formula) {
    const r = row(label, ro(typeof v === 'number' ? fmtS(v) : typeof v === 'boolean' ? t(v ? 'family.yes' : 'family.no') : String(v ?? '')), id);
    r.title = `= ${p.formula}`;
    return r;
  }
  if (p.dataType === 'boolean') return checkbox(label, v === true, set, id);
  if (p.dataType === 'material') return row(label, materialSelect(q, v as GlobalId | null, null, set, id));
  if (p.dataType === 'finish') return row(label, finishSelect(q, v as GlobalId | null, set, id));
  if (p.dataType === 'text') return row(label, textInput(String(v ?? ''), set, id));
  return row(label, numberInput(Number(v), (n) => (Number.isFinite(n) ? set(n) : act.toast(t('msg.needNumber'))), id));
}

function typeRows(type: ElementType, family: Family, q: ModelQuery, act: PropsActions, oa: OpeningActions, ids: GlobalId[]): HTMLElement[] {
  const n = q.instancesOf(type.id).length;
  return [
    row('', h('div', { class: 'btnpair' }, button(t('family.edit'), 'opening-edit-family', () => oa.editFamily(family.id, type.id)), button(t('family.newType'), 'opening-new-type', () => oa.newType(type.id, ids)))),
    sec(n > 1 ? tf('family.typeValuesN', { n }) : t('family.typeValues')),
    ...family.params.filter((p) => p.scope === 'type' && !p.formula).map((p) => valueRow(p, type.values && Object.hasOwn(type.values, p.key) ? type.values[p.key]! : p.value, q, act, (v) => oa.setTypeValue(type.id, p.key, v))),
  ];
}

export interface OpeningSettings {
  /** 문·창마다 마지막에 쓴 유형 */
  readonly type: Partial<Record<FamilyCategory, GlobalId>>;
  readonly sill: Record<WallCategory, number>;
  faceFlipped: boolean;
  handFlipped: boolean;
  /** 새 개구부의 옆면 막기 */
  lining: boolean;
}

/** 설정에서 실제로 쓸 유형 (지운 유형이면 첫 패밀리의 첫 유형) */
export function currentOpeningType(s: OpeningSettings, category: FamilyCategory, q: ModelQuery): ElementType | undefined {
  const own = s.type[category] && q.get(s.type[category], 'type');
  const f = q.families(category).find((x) => q.familyTypes(x.id).length);
  if (own || !f) return own || undefined;
  // 처음에는 패밀리의 기본 폭을 가진 유형
  const types = q.familyTypes(f.id);
  return types.find((x) => x.values?.W === f.params.find((p) => p.key === 'W')?.value) ?? types[0];
}

/** 놓는 중 */
export function openingPlaceProps(s: OpeningSettings, category: WallCategory, q: ModelQuery, act: PropsActions, oa: OpeningActions, changed: () => void): HTMLElement[] {
  const type = currentOpeningType(s, category, q);
  const family = type?.family && q.get(type.family, 'family');
  const out: HTMLElement[] = [h('h3', { text: tf('props.op', { op: t(`op.${category}`) }) })];
  out.push(row(t('props.type'), openingTypeSelect(q, category, type?.id ?? null, (id) => ((s.type[category] = id), changed()))));
  out.push(row(`${t('param.sill')} (mm)`, numberInput(s.sill[category], (v) => (Number.isFinite(v) ? ((s.sill[category] = v), changed()) : act.toast(t('msg.needNumber'))), 'prop-sill')));
  if (category === 'opening') out.push(checkbox(t('opening.lining'), s.lining, (v) => ((s.lining = v), changed()), 'prop-lining'), help(t('help.opening.lining')));
  if (type && family) out.push(...typeRows(type, family, q, act, oa, []));
  out.push(help(t('help.opening.place')));
  return out;
}

/** 고른 문·창 하나 */
export function openingProps(el: FamilyElement, q: ModelQuery, registry: ParameterRegistry, act: PropsActions, oa: OpeningActions): HTMLElement[] {
  const type = q.typeOf(el.id)!;
  const family = q.get(type.family!, 'family')!;
  const val = (key: string) => registry.valueOf(el.params, key);
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${tWithIfc(`element.${family.category}`)}` })];
  out.push(row(t('props.name'), textInput(el.name, (v) => act.rename(el.id, v), 'prop-name')));
  out.push(row(t('family.title'), ro(family.name), 'prop-family'));
  out.push(row(t('props.type'), openingTypeSelect(q, family.category, type.id, (id) => oa.setType([el.id], id))));
  if (family.nested) out.push(row(t('family.nested'), ro(family.nested.map((n) => (n.family.shared ? tf('family.nested.counted', { name: n.name }) : n.name)).join(', ')), 'prop-nested'));
  out.push(sec(t('group.constraints')));
  out.push(row(t('props.baseLevel'), levelSelect(q, q.levelOf(el.id)!.id, (id) => act.setElementLevel([el.id], id), 'prop-level')));
  out.push(row(`${t('param.sill')} (mm)`, numberInput(Number(val('baseOffset')), (v) => (Number.isFinite(v) ? oa.edit(el.id, { sill: v }) : act.toast(t('msg.needNumber'))), 'prop-sill')));
  const free = el.recipe.free;
  if (free) {
    const put = (change: Partial<typeof free>) => (v: number) => (Number.isFinite(v) ? oa.edit(el.id, { free: { ...free, ...change, ...(change.angle === undefined ? { thickness: v } : { angle: v }) } }) : act.toast(t('msg.needNumber')));
    out.push(row(`${t('opening.free.thickness')} (mm)`, numberInput(free.thickness, put({}), 'prop-free-thickness')));
    out.push(row(t('opening.free.angle'), numberInput(free.angle, put({ angle: 0 }), 'prop-free-angle')));
    out.push(help(t('help.opening.free')));
  }
  out.push(row('', h('div', { class: 'btnpair' },
    button(t('opening.flipHand'), 'opening-flip-hand', () => oa.edit(el.id, { handFlipped: !el.recipe.handFlipped })),
    button(t('opening.flipFace'), 'opening-flip-face', () => oa.edit(el.id, { faceFlipped: !el.recipe.faceFlipped })))));
  if (family.category === 'opening') {
    out.push(checkbox(t('opening.lining'), !!el.recipe.lining, (v) => oa.edit(el.id, { lining: v }), 'prop-lining'));
    const board = Families.of(q, registry).frame(el)?.board;
    const m = board?.material && q.get(board.material, 'material');
    if (el.recipe.lining) out.push(row(t('opening.lining.material'), ro(board ? `${m ? shown(m.name) : '—'} ${fmtS(board.thickness)} mm` : t('opening.lining.none')), 'prop-lining-material'));
  }
  // 다른 문·창이 뚫은 자리에 끼운 것 (패밀리 안에서 나온 것)
  const { shift = 0, noCut } = el.recipe;
  if (shift || noCut) {
    out.push(row(`${t('opening.shift')} (mm)`, numberInput(shift, (v) => (Number.isFinite(v) ? oa.edit(el.id, { shift: v }) : act.toast(t('msg.needNumber'))), 'prop-shift')));
    if (!free) out.push(checkbox(t('opening.cuts'), !noCut, (v) => oa.edit(el.id, { noCut: !v }), 'prop-cuts'));
  }
  const own = family.params.filter((p) => p.scope === 'instance');
  if (own.length) {
    out.push(sec(t('family.instanceValues')));
    try {
      const { get } = Families.of(q, registry).build(el);
      for (const p of own) out.push(valueRow(p, get(p.key), q, act, (v) => oa.edit(el.id, { values: { [p.key]: v } })));
    } catch (e) {
      if (!(e instanceof FamilyError)) throw e;
    }
  }
  out.push(...typeRows(type, family, q, act, oa, [el.id]));
  out.push(sec(t('group.identity')));
  for (const key of ['mark', 'comments'] as const) out.push(row(t(`param.${key}`), textInput(String(val(key) ?? ''), (v) => act.setParam(el.id, key, v), `prop-${key}`)));
  out.push(help(t('help.opening.selected')));
  return out;
}

/** 문만, 또는 창만 여럿 */
export function openingMultiRows(els: readonly FamilyElement[], q: ModelQuery, oa: OpeningActions): HTMLElement[] {
  const cats = new Set(els.map((e) => q.get(q.typeOf(e.id)!.family!, 'family')!.category));
  if (cats.size !== 1) return [];
  const types = new Set(els.map((e) => q.typeOf(e.id)?.id));
  return [row(t('props.type'), openingTypeSelect(q, [...cats][0]!, types.size === 1 ? [...types][0]! : null, (id) => oa.setType(els.map((e) => e.id), id)))];
}

// ───────── 구성요소: 바닥 위에 놓는 패밀리 ─────────
export interface ComponentSettings {
  typeId: GlobalId | null;
  angle: number;
  offset: number;
  handFlipped: boolean;
}

/** 놓을 유형 (지웠거나 정하지 않았으면 첫 패밀리의 첫 유형) */
export function currentComponentType(s: ComponentSettings, q: ModelQuery): ElementType | undefined {
  const own = s.typeId ? q.get(s.typeId, 'type') : undefined;
  return own ?? FLOOR_CATEGORIES.flatMap((c) => q.families(c)).flatMap((f) => q.familyTypes(f.id))[0];
}

/** 분류와 패밀리마다 묶은 유형 목록 */
function componentTypeSelect(q: ModelQuery, value: GlobalId, onChange: (id: GlobalId) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-component-type' });
  for (const c of FLOOR_CATEGORIES) for (const f of q.families(c)) el.append(h('optgroup', { label: `${t(`element.${c}`)} — ${shown(f.name)}` }, ...q.familyTypes(f.id).map((x) => h('option', { value: x.id, text: x.name, selected: x.id === value }))));
  el.addEventListener('change', () => (el.blur(), onChange(el.value as GlobalId)));
  return el;
}

/** 놓는 중 */
export function componentPlaceProps(s: ComponentSettings, q: ModelQuery, act: PropsActions, oa: OpeningActions, changed: () => void): HTMLElement[] {
  const type = currentComponentType(s, q);
  const family = type?.family && q.get(type.family, 'family');
  const out: HTMLElement[] = [h('h3', { text: tf('props.op', { op: t('op.component') }) })];
  if (!type || !family) return [...out, help(t('msg.component.none'))];
  const put = (key: 'angle' | 'offset') => (v: number) => (Number.isFinite(v) ? ((s[key] = v), changed()) : act.toast(t('msg.needNumber')));
  out.push(row(t('props.type'), componentTypeSelect(q, type.id, (id) => ((s.typeId = id), changed()))));
  out.push(row(`${t('component.offset')} (mm)`, numberInput(s.offset, put('offset'), 'prop-offset')));
  out.push(row(t('component.angle'), numberInput(s.angle, put('angle'), 'prop-angle')));
  out.push(row('', h('div', { class: 'btnpair' },
    button(t('component.turn'), 'component-turn', () => ((s.angle = (s.angle + 90) % 360), changed())),
    button(t('opening.flipHand'), 'component-flip', () => ((s.handFlipped = !s.handFlipped), changed())))));
  out.push(...typeRows(type, family, q, act, oa, []));
  out.push(help(t('help.component.place')));
  return out;
}

/** 고른 구성요소 하나 */
export function componentProps(el: FamilyElement, q: ModelQuery, registry: ParameterRegistry, act: PropsActions, oa: OpeningActions): HTMLElement[] {
  const type = q.typeOf(el.id)!;
  const family = q.get(type.family!, 'family')!;
  const val = (key: string) => registry.valueOf(el.params, key);
  const angle = el.recipe.angle ?? 0;
  const num = (key: 'angle' | 'offset') => (v: number) => (Number.isFinite(v) ? oa.editComponent(el.id, { [key]: v }) : act.toast(t('msg.needNumber')));
  const out: HTMLElement[] = [
    h('h3', { text: `${t('props.title')} — ${tWithIfc(`element.${family.category}`)}` }),
    row(t('props.name'), textInput(el.name, (v) => act.rename(el.id, v), 'prop-name')),
    row(t('family.title'), ro(family.name), 'prop-family'),
    row(t('props.type'), openingTypeSelect(q, family.category, type.id, (id) => oa.setType([el.id], id))),
    ...(family.nested ? [row(t('family.nested'), ro(family.nested.map((n) => (n.family.shared ? tf('family.nested.counted', { name: n.name }) : n.name)).join(', ')), 'prop-nested')] : []),
    sec(t('group.constraints')),
    row(t('props.baseLevel'), levelSelect(q, q.levelOf(el.id)!.id, (id) => act.setElementLevel([el.id], id), 'prop-level')),
    row(`${t('component.offset')} (mm)`, numberInput(Number(val('baseOffset')), num('offset'), 'prop-offset')),
    row(t('component.angle'), numberInput(angle, num('angle'), 'prop-angle')),
    row('', h('div', { class: 'btnpair' },
      button(t('component.turn'), 'component-turn', () => oa.editComponent(el.id, { angle: angle + 90 })),
      button(t('opening.flipHand'), 'component-flip', () => oa.editComponent(el.id, { handFlipped: !el.recipe.handFlipped })))),
  ];
  const own = family.params.filter((p) => p.scope === 'instance');
  if (own.length) {
    out.push(sec(t('family.instanceValues')));
    const { get } = Families.of(q, registry).build(el);
    for (const p of own) out.push(valueRow(p, get(p.key), q, act, (v) => oa.editComponent(el.id, { values: { [p.key]: v } })));
  }
  out.push(...typeRows(type, family, q, act, oa, [el.id]), sec(t('group.identity')));
  for (const key of ['mark', 'comments'] as const) out.push(row(t(`param.${key}`), textInput(String(val(key) ?? ''), (v) => act.setParam(el.id, key, v), `prop-${key}`)));
  out.push(help(t('help.component.selected')));
  return out;
}
