// 벽 속성창: 그리는 중의 설정, 고른 벽, 여러 벽.
import { partName } from '../model/parts';
import { t, tf, tWithIfc } from '../i18n';
import type { GlobalId } from '../model/globalId';
import { elementParts } from '../model/forms';
import type { ParameterRegistry } from '../model/parameters';
import type { ModelQuery } from '../model/query';
import type { ElementType, Level } from '../model/types';
import { lineLength, typeLayers, WALL_LOCATIONS, wallBaseHeight, wallHeight, wallWidth, type WallElement, type WallLocation } from '../model/wall';
import { h } from './dom';
import { fmtS } from './format';
import { checkbox, help, levelSelect, numberInput, partVolumeRows, ro, row, sec, textInput, type KernelInfo, type PropsActions } from './propsPanel';
import type { SketchController } from './sketch/sketchTool';

/** 벽 그리기 설정 */
export interface WallSettings {
  typeId: GlobalId | null;
  locationLine: WallLocation;
  flipped: boolean;
  baseOffset: number;
  /** undefined = 자동(바로 위 레벨, 없으면 미연결), null = 미연결 */
  top: GlobalId | null | undefined;
  topOffset: number;
  height: number;
  capTop: boolean;
}
export const wallSettings = (): WallSettings => ({ typeId: null, locationLine: 'coreCenter', flipped: false, baseOffset: 0, top: undefined, topOffset: 0, height: 3000, capTop: false });

export const wallTypes = (q: ModelQuery): ElementType[] =>
  q.all('type').filter((x) => x.ifcClass === 'IfcWallType').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));

/** 설정에서 실제로 쓸 유형 (지운 유형이면 첫 유형) */
export const currentWallType = (s: WallSettings, q: ModelQuery): ElementType | undefined => wallTypes(q).find((x) => x.id === s.typeId) ?? wallTypes(q).find((x) => typeLayers(x)[0]?.part === 'exterior') ?? wallTypes(q)[0];

/** 상단 레벨: 정한 레벨이 아래 레벨보다 높지 않으면 자동으로 */
export function wallTop(s: WallSettings, q: ModelQuery, base: Level): Level | null {
  if (s.top === null) return null;
  const above = q.levels().filter((l) => l.elevation > base.elevation);
  return above.find((l) => l.id === s.top) ?? above[0] ?? null;
}

function typeSelect(q: ModelQuery, value: GlobalId | null, onChange: (id: GlobalId) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-wall-type' });
  if (!value) el.append(h('option', { value: '', text: t('part.mixed'), selected: true, disabled: true }));
  for (const x of wallTypes(q)) el.append(h('option', { value: x.id, text: x.name, selected: x.id === value }));
  el.addEventListener('change', () => (el.blur(), onChange(el.value as GlobalId)));
  return el;
}

function topSelect(q: ModelQuery, base: Level, value: GlobalId | null, onChange: (id: GlobalId | null) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-wall-top' });
  el.append(h('option', { value: '', text: t('wall.unconnected'), selected: !value }));
  for (const l of q.levels()) if (l.id !== base.id) el.append(h('option', { value: l.id, text: tf('wall.upTo', { name: l.name }), selected: l.id === value }));
  el.addEventListener('change', () => (el.blur(), onChange((el.value || null) as GlobalId | null)));
  return el;
}

function locationSelect(value: WallLocation | null, onChange: (v: WallLocation) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-wall-location' });
  if (!value) el.append(h('option', { value: '', text: t('wall.location.exploded'), selected: true, disabled: true })); // 익스플로드한 조각
  for (const v of WALL_LOCATIONS) el.append(h('option', { value: v, text: t(`wall.location.${v}`), selected: v === value }));
  el.addEventListener('change', () => (el.blur(), onChange(el.value as WallLocation)));
  return el;
}

const button = (text: string, id: string, run: () => void) => {
  const b = h('button', { class: 'lv-add', 'data-testid': id, text });
  b.addEventListener('click', run);
  return b;
};

export interface WallActions {
  /** 그리기 설정 바꾸기 */
  settings(change: Partial<WallSettings>): void;
  setType(ids: GlobalId[], typeId: GlobalId): void;
  flip(ids: GlobalId[]): void;
  setLocation(id: GlobalId, v: WallLocation): void;
  editType(typeId: GlobalId): void;
  /** 정면의 모양 고치기 / 네모로 되돌리기 */
  editProfile(id: GlobalId): void;
  resetProfile(id: GlobalId): void;
}

/** 벽 그리는 중 */
export function wallDrawProps(sk: SketchController, s: WallSettings, q: ModelQuery, act: PropsActions, wa: WallActions): HTMLElement[] {
  const base = q.get(sk.setup.levelId, 'level')!;
  const type = currentWallType(s, q);
  const top = wallTop(s, q, base);
  const out: HTMLElement[] = [h('h3', { text: t('wall.drawing') })];
  out.push(row(t('props.type'), typeSelect(q, type?.id ?? null, (id) => wa.settings({ typeId: id }))));
  if (type) out.push(row('', button(t('wallType.edit'), 'wall-edit-type', () => wa.editType(type.id))), row(t('wall.width'), ro(`${fmtS(wallWidth(typeLayers(type)))} mm`), 'prop-wall-width'));
  out.push(sec(t('group.constraints')));
  out.push(row(t('param.locationLine'), locationSelect(s.locationLine, (v) => wa.settings({ locationLine: v }))));
  out.push(checkbox(t('wall.flip'), s.flipped, (v) => wa.settings({ flipped: v }), 'opt-wall-flip'));
  out.push(row(t('props.baseLevel'), levelSelect(q, base.id, (id) => act.setActiveLevel(id), 'prop-sk-level')));
  const num = (key: 'baseOffset' | 'topOffset' | 'height', v: number) => Number.isFinite(v) && (key !== 'height' || v > 0) ? wa.settings({ [key]: v }) : act.toast(t(Number.isFinite(v) ? 'sketch.error.height' : 'msg.needNumber'));
  out.push(row(`${t('param.baseOffset')} (mm)`, numberInput(s.baseOffset, (v) => num('baseOffset', v), 'prop-wall-base')));
  out.push(row(t('param.topLevel'), topSelect(q, base, top?.id ?? null, (id) => wa.settings({ top: id }))));
  if (top) out.push(row(`${t('param.topOffset')} (mm)`, numberInput(s.topOffset, (v) => num('topOffset', v), 'prop-wall-topOffset')));
  else out.push(row(`${t('param.height')} (mm)`, numberInput(s.height, (v) => num('height', v), 'prop-wall-height')));
  out.push(checkbox(t('param.capTop'), s.capTop, (v) => wa.settings({ capTop: v }), 'opt-wall-cap'));
  if (sk.tool === 'polygon') out.push(row(t('props.sides'), numberInput(sk.options.sides, (v) => act.sketchParam('sides', v), 'prop-sides', { step: '1', min: '3', max: '64' })));
  out.push(help(t('help.wall.side'), t('help.wall.end'), t('help.sketch.number')));
  return out;
}

/** 고른 벽 하나 */
export function wallProps(el: WallElement, q: ModelQuery, registry: ParameterRegistry, act: PropsActions, wa: WallActions, info: KernelInfo | null): HTMLElement[] {
  const base = q.levelOf(el.id)!;
  const type = q.typeOf(el.id)!;
  const val = (key: string) => registry.valueOf(el.params, key);
  const top = val('topLevel') as GlobalId | null;
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${tWithIfc('element.wall')}` })];
  out.push(row(t('props.name'), textInput(el.name, (v) => act.rename(el.id, v), 'prop-name')));
  out.push(row(t('props.type'), typeSelect(q, type.id, (id) => wa.setType([el.id], id))), row('', button(t('wallType.edit'), 'wall-edit-type', () => wa.editType(type.id))));
  out.push(row(t('param.part'), ro([...new Set(elementParts(el, registry, q).map((p) => partName(q, p.part)))].join(' · ')), 'prop-wall-parts'));
  out.push(sec(t('group.constraints')));
  out.push(row(t('param.locationLine'), locationSelect(!el.params.lineOffset ? (val('locationLine') as WallLocation) : null, (v) => wa.setLocation(el.id, v))));
  out.push(row('', button(t('wall.flip'), 'wall-flip', () => wa.flip([el.id]))));
  out.push(row(t('props.baseLevel'), levelSelect(q, base.id, (id) => act.setElementLevel([el.id], id), 'prop-level')));
  out.push(row(`${t('param.baseOffset')} (mm)`, numberInput(Number(val('baseOffset')), (v) => act.setParam(el.id, 'baseOffset', v), 'prop-baseOffset')));
  out.push(row(t('param.topLevel'), topSelect(q, base, top, (id) => act.setParam(el.id, 'topLevel', id))));
  if (top) out.push(row(`${t('param.topOffset')} (mm)`, numberInput(Number(val('topOffset')), (v) => act.setParam(el.id, 'topOffset', v), 'prop-topOffset')));
  for (const [key, id] of [['noJoinStart', 'opt-join-start'], ['noJoinEnd', 'opt-join-end']] as const) out.push(checkbox(t(`wall.${key}`), val(key) !== true, (v) => act.setParam(el.id, key, v ? null : true), id));
  out.push(checkbox(t('param.capTop'), val('capTop') === true, (v) => act.setParam(el.id, 'capTop', v || null), 'opt-cap-top'));
  const height = wallBaseHeight(el, q, registry);
  out.push(top ? row(`${t('param.height')} (mm)`, ro(fmtS(height)), 'prop-height') : row(`${t('param.height')} (mm)`, numberInput(height, (v) => act.setParam(el.id, 'height', v), 'prop-height')));
  if (!el.recipe.line.mid) out.push(row(t('wall.profile'), button(t('wall.profile.edit'), 'wall-profile', () => wa.editProfile(el.id))));
  if (el.recipe.profile) out.push(row('', button(t('wall.profile.reset'), 'wall-profile-reset', () => wa.resetProfile(el.id))), row(`${t('wall.profile.top')} (mm)`, ro(fmtS(wallHeight(el, q, registry))), 'prop-wall-profile-top'));
  out.push(sec(t('group.dimensions')));
  out.push(row(t('wall.length'), ro(`${fmtS(lineLength(el.recipe.line))} mm`), 'prop-wall-length'));
  out.push(row(t('wall.width'), ro(`${fmtS(wallWidth(typeLayers(type)))} mm`), 'prop-wall-width'));
  out.push(row(t('param.volume'), ro(`${((info?.volume ?? 0) / 1e9).toFixed(4)} m³`), 'prop-volume'), ...partVolumeRows(info?.parts, 'prop-volume', q));
  out.push(sec(t('group.identity')));
  for (const key of ['mark', 'comments'] as const) out.push(row(t(`param.${key}`), textInput(String(val(key) ?? ''), (v) => act.setParam(el.id, key, v), `prop-${key}`)));
  out.push(help(t('help.wall.selected'), t('help.wall.cap')));
  return out;
}

/** 벽만 여럿 골랐을 때 더하는 줄 */
export function wallMultiRows(els: readonly WallElement[], q: ModelQuery, wa: WallActions): HTMLElement[] {
  const ids = els.map((e) => e.id);
  const types = new Set(els.map((e) => q.typeOf(e.id)?.id));
  return [row(t('props.type'), typeSelect(q, types.size === 1 ? [...types][0]! : null, (id) => wa.setType(ids, id))), row('', button(t('wall.flip'), 'wall-flip', () => wa.flip(ids)))];
}
