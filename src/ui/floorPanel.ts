// 바닥 속성창: 스케치 중의 설정, 고른 바닥, 여러 바닥.
import { partName } from '../model/parts';
import { t, tf, tWithIfc } from '../i18n';
import { fixedLayers } from '../model/ceiling';
import { faceCount, isCeiling, type CeilingElement, type FloorElement } from '../model/floor';
import { FloorJoins } from '../model/floorJoin';
import { elementParts } from '../model/forms';
import type { GlobalId } from '../model/globalId';
import type { ParameterRegistry } from '../model/parameters';
import type { ModelQuery } from '../model/query';
import type { ElementType, FloorSlope } from '../model/types';
import { typeLayers, wallWidth } from '../model/wall';
import { h } from './dom';
import { allPoints, parseSlope, slopeInfo, slopeRatio, slopeText, type FloorGrips } from './floorGrips';
import { fmtS } from './format';
import { checkbox, help, levelSelect, numberInput, partVolumeRows, ro, row, sec, textInput, type KernelInfo, type PropsActions } from './propsPanel';
import type { SketchController } from './sketch/sketchTool';

export const floorTypes = (q: ModelQuery): ElementType[] =>
  q.all('type').filter((x) => x.ifcClass === 'IfcSlabType').sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));

/** 새 바닥의 유형: 마지막에 쓴 것, 없으면 마감까지 있는 유형 */
export const currentFloorType = (id: GlobalId | null, q: ModelQuery): ElementType | undefined => {
  const all = floorTypes(q);
  return all.find((x) => x.id === id) ?? all.find((x) => typeLayers(x).length > 1) ?? all[0];
};

export interface FaceActions {
  setFace(id: GlobalId, on: boolean): void;
  editFace(id: GlobalId): void;
}

/** 노출 측면 컨트롤 (콜리, 결정사항 2026-12-28 (3)): 맨 위(천장은 맨 아래) 재료만의 경계 */
export function faceRows(el: FloorElement | CeilingElement, q: ModelQuery, act: FaceActions): HTMLElement[] {
  const ceiling = isCeiling(el);
  const layers = typeLayers(q.typeOf(el.id));
  const list = ceiling ? [...fixedLayers(layers)].reverse() : layers;
  const n = faceCount(ceiling ? fixedLayers(layers) : layers, ceiling);
  const on = !!el.recipe.face;
  if (!n && !on) return [];
  const id = list[0] && (list[0].material ?? q.defaultMaterial(list[0].part));
  const out = [sec(t('plate.face')), checkbox(t('plate.face.on'), on, (v) => act.setFace(el.id, v), 'prop-face')];
  if (on) {
    out.push(row(t('plate.face.material'), ro((id && q.get(id, 'material')?.name) || '—'), 'prop-face-material'));
    out.push(row('', button(t('plate.face.edit'), 'face-edit', () => act.editFace(el.id))));
  }
  out.push(help(t(ceiling ? 'help.ceiling.face' : 'help.floor.face')));
  return out;
}

export interface FloorActions extends FaceActions {
  /** 스케치 중인 새 바닥의 유형 */
  pickType(id: GlobalId): void;
  setType(ids: GlobalId[], typeId: GlobalId): void;
  editType(typeId: GlobalId): void;
  /** 벽 구조의 바깥선을 경계로 넣기 */
  fromWalls(): void;
  /** 막은 옆면을 진짜 벽으로 */
  detachSides(id: GlobalId): void;
  editSketch(id: GlobalId): void;
  drawSlope(id: GlobalId): void;
  setSlope(id: GlobalId, slope: FloorSlope | null): void;
  /** 꼭짓점과 높이 점 보이기 */
  editPoints(id: GlobalId): void;
  addPoints(id: GlobalId): void;
  addFolds(id: GlobalId): void;
  picked(): FloorGrips['picked'];
  setHeight(i: number, z: number): void;
  removePicked(): void;
}

/** 경사: 평평 / 화살표 / 높이 점 */
function slopeRows(el: FloorElement, q: ModelQuery, act: PropsActions, fa: FloorActions, editing: boolean): HTMLElement[] {
  const { slope, points } = el.recipe;
  const out = [sec(t('floor.slope'))];
  const flat = () => row('', button(t('floor.slope.clear'), 'floor-flat', () => fa.setSlope(el.id, null)));
  if (slope) {
    const k = slopeRatio(slope);
    const L = Math.hypot(slope.b[0] - slope.a[0], slope.b[1] - slope.a[1]);
    const input = textInput(slopeText(k), (v) => {
      const n = parseSlope(v);
      if (n === null) return act.toast(t('floor.slope.bad'));
      fa.setSlope(el.id, { ...slope, zb: slope.za - n * L });
    }, 'prop-floor-slope');
    out.push(row(t('floor.slope.value'), input), row('', ro(slopeInfo(k)), 'prop-floor-slope-info'));
    out.push(row(`${t('floor.slope.start')} (mm)`, numberInput(slope.za, (v) => (Number.isFinite(v) ? fa.setSlope(el.id, { ...slope, za: v }) : act.toast(t('msg.needNumber'))), 'prop-floor-za')));
    out.push(row(`${t('floor.slope.end')} (mm)`, numberInput(slope.zb, (v) => (Number.isFinite(v) ? fa.setSlope(el.id, { ...slope, zb: v }) : act.toast(t('msg.needNumber'))), 'prop-floor-zb')));
    out.push(row('', button(t('floor.slope.redraw'), 'floor-slope-draw', () => fa.drawSlope(el.id))), flat(), help(t('help.floor.slope')));
  } else if (points || editing) {
    const p = fa.picked();
    const all = allPoints(el.recipe);
    out.push(row(t('floor.points'), ro(tf('floor.points.count', { n: points?.length ?? 0, f: el.recipe.folds?.length ?? 0 })), 'prop-floor-points'));
    if (p?.kind === 'point' && all[p.i]) {
      out.push(row(`${t('floor.point.z')} (mm)`, numberInput(all[p.i]!.z, (v) => fa.setHeight(p.i, v), 'prop-floor-point-z')));
      if (p.i < (points?.length ?? 0)) out.push(row('', button(t('floor.point.remove'), 'floor-point-remove', () => fa.removePicked())));
    } else if (p?.kind === 'fold') out.push(row('', button(t('floor.fold.remove'), 'floor-fold-remove', () => fa.removePicked())));
    out.push(row('', button(t('floor.point.add'), 'floor-point-add', () => fa.addPoints(el.id))), row('', button(t('floor.fold.add'), 'floor-fold-add', () => fa.addFolds(el.id))));
    if (points) out.push(flat());
    out.push(help(t('help.floor.points')));
  } else out.push(row('', button(t('floor.slope.draw'), 'floor-slope-draw', () => fa.drawSlope(el.id))), row('', button(t('floor.points.edit'), 'floor-points-edit', () => fa.editPoints(el.id))));
  if (slope || points) {
    const v = typeLayers(q.typeOf(el.id)).find((l) => l.variable);
    const id = v && (v.material ?? q.defaultMaterial(v.part));
    out.push(row(t('floor.vary'), ro(v ? ((id && q.get(id, 'material')?.name) || partName(q, v.part)) : t('floor.vary.none')), 'prop-floor-vary'));
  }
  return out;
}

function typeSelect(q: ModelQuery, value: GlobalId | null, onChange: (id: GlobalId) => void): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': 'prop-floor-type' });
  if (!value) el.append(h('option', { value: '', text: t('part.mixed'), selected: true, disabled: true }));
  for (const x of floorTypes(q)) el.append(h('option', { value: x.id, text: x.name, selected: x.id === value }));
  el.addEventListener('change', () => (el.blur(), onChange(el.value as GlobalId)));
  return el;
}
const button = (text: string, id: string, run: () => void) => {
  const b = h('button', { class: 'lv-add', 'data-testid': id, text });
  b.addEventListener('click', run);
  return b;
};
const typeRows = (q: ModelQuery, type: ElementType, fa: FloorActions, set: (id: GlobalId) => void) => [
  row(t('props.type'), typeSelect(q, type.id, set)),
  row('', button(t('wallType.edit'), 'floor-edit-type', () => fa.editType(type.id))),
  row(t('floor.thickness'), ro(`${fmtS(wallWidth(typeLayers(type)))} mm`), 'prop-floor-thickness'),
];

/** 스케치 속성창 위쪽: 유형, 윗면 높이, 벽 바깥선 */
export function floorSketchRows(sk: SketchController, q: ModelQuery, act: PropsActions, fa: FloorActions, typeId: GlobalId | null): HTMLElement[] {
  const type = sk.editingId ? q.typeOf(sk.editingId) : currentFloorType(typeId, q);
  const out = type ? typeRows(q, type, fa, (id) => (sk.editingId ? fa.setType([sk.editingId], id) : fa.pickType(id))) : [];
  out.push(row(`${t('floor.topOffset')} (mm)`, numberInput(sk.baseOffset, (v) => act.sketchParam('baseOffset', v), 'prop-sk-base')));
  if (!sk.editingId) out.push(row('', button(t('floor.fromWalls'), 'floor-from-walls', () => fa.fromWalls())));
  out.push(help(t('help.floor.sketch')));
  return out;
}

/** 고른 바닥 하나 */
export function floorProps(el: FloorElement, q: ModelQuery, registry: ParameterRegistry, act: PropsActions, fa: FloorActions, info: KernelInfo | null, editing = false): HTMLElement[] {
  const val = (key: string) => registry.valueOf(el.params, key);
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${tWithIfc('element.floor')}` })];
  out.push(row(t('props.name'), textInput(el.name, (v) => act.rename(el.id, v), 'prop-name')));
  out.push(...typeRows(q, q.typeOf(el.id)!, fa, (id) => fa.setType([el.id], id)));
  out.push(row(t('param.part'), ro([...new Set(elementParts(el, registry, q).map((p) => partName(q, p.part)))].join(' · ')), 'prop-floor-parts'));
  out.push(sec(t('group.constraints')));
  out.push(row(t('spatial.level'), levelSelect(q, q.levelOf(el.id)!.id, (id) => act.setElementLevel([el.id], id), 'prop-level')));
  out.push(row(`${t('floor.topOffset')} (mm)`, numberInput(Number(val('baseOffset')), (v) => act.setParam(el.id, 'baseOffset', v), 'prop-baseOffset')));
  out.push(row('', button(t('floor.editSketch'), 'floor-edit-sketch', () => fa.editSketch(el.id))));
  // 노출 측면을 따로 그리면 옆면 막기는 쉰다
  if (!el.recipe.face) out.push(checkbox(t('param.closeSides'), val('closeSides') === true, (v) => act.setParam(el.id, 'closeSides', v), 'prop-closeSides'), ...(FloorJoins.of(q, registry).hasSides(el.id) ? [row('', button(t('floor.sides.detach'), 'floor-detach-sides', () => fa.detachSides(el.id)))] : []), help(t('help.floor.closeSides')));
  out.push(...slopeRows(el, q, act, fa, editing), ...faceRows(el, q, fa));
  out.push(sec(t('group.dimensions')));
  out.push(row(t('floor.area'), ro(`${((q.derived(el, registry)?.footprintArea ?? 0) / 1e6).toFixed(4)} m²`), 'prop-footprintArea'));
  const holes = el.recipe.profile.holes?.length ?? 0;
  if (holes) out.push(row(t('props.holes'), ro(String(holes)), 'prop-holes'));
  out.push(row(t('param.volume'), ro(`${((info?.volume ?? 0) / 1e9).toFixed(4)} m³`), 'prop-volume'), ...partVolumeRows(info?.parts, 'prop-volume', q));
  out.push(sec(t('group.identity')));
  for (const key of ['mark', 'comments'] as const) out.push(row(t(`param.${key}`), textInput(String(val(key) ?? ''), (v) => act.setParam(el.id, key, v), `prop-${key}`)));
  out.push(help(t('help.floor.selected')));
  return out;
}

/** 바닥만 여럿 골랐을 때 더하는 줄 */
export function floorMultiRows(els: readonly FloorElement[], q: ModelQuery, fa: FloorActions): HTMLElement[] {
  const types = new Set(els.map((e) => q.typeOf(e.id)?.id));
  return [row(t('props.type'), typeSelect(q, types.size === 1 ? [...types][0]! : null, (id) => fa.setType(els.map((e) => e.id), id)))];
}
