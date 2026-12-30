// 링크 파일을 골랐을 때의 속성창
import { lang, t, tf } from '../../i18n';
import type { GlobalId } from '../../model/globalId';
import type { ModelQuery } from '../../model/query';
import { allParts, partName } from '../../model/parts';
import type { PartRole, Point3, Underlay } from '../../model/types';
import type { UnderlayGeometry } from '../../underlay/types';
import { h } from '../dom';
import { fmtS } from '../format';
import { checkbox, help, levelSelect, numberInput, ro, row, sec, textInput } from '../propsPanel';
import type { SourceInfo } from './linkSources';
import { onWhite, type UnderlayStatus } from './underlayView';

export interface UnderlayActions {
  edit(change: { name?: string; origin?: Point3; angle?: number; unit?: number; levelId?: GlobalId; upright?: boolean; page?: number; hidden?: boolean; colored?: boolean; attach?: boolean; pinned?: boolean; hiddenLayers?: string[]; part?: PartRole | null; layerParts?: Record<string, PartRole | null> }): void;
  op(op: 'move' | 'copy' | 'rotate' | 'scale'): void;
  calibrate(): void;
  pin(on: boolean): void;
  /** 원본에서 다시 읽는다. 원본을 모르면 파일을 고른다 */
  reload(): void;
  /** 다른 파일로 바꾼다 */
  replace(): void;
  unlock(): void;
  chooseFolder(): void;
  fit(): void;
  /** .obm을 우리 요소로 바꾼다 */
  bind(): void;
  remove(): void;
  toast(msg: string): void;
}

const SCALES = [1, 20, 30, 50, 60, 100, 150, 200, 250, 300, 400, 500, 600, 1000, 1200] as const;
const UNITS = [['mm', 1], ['cm', 10], ['m', 1000], ['inch', 25.4], ['ft', 304.8]] as const;

/** 요소 구분 고르기. first = 정하지 않았을 때의 문구 */
function partSelect(q: ModelQuery, value: PartRole | undefined, first: string, set: (p: PartRole | null) => void, id: string): HTMLSelectElement {
  const el = h('select', { class: 'lsel', 'data-testid': id });
  el.append(h('option', { value: '', text: first, selected: !value }));
  for (const p of allParts(q)) el.append(h('option', { value: p, text: partName(q, p), selected: p === value }));
  el.addEventListener('change', () => (el.blur(), set((el.value || null) as PartRole | null)));
  return el;
}

export function underlayProps(u: Underlay, q: ModelQuery, status: UnderlayStatus, g: UnderlayGeometry | null, source: SourceInfo, act: UnderlayActions): HTMLElement[] {
  const num = (v: number, set: (v: number) => void, id: string, ok = (x: number) => Number.isFinite(x)) => numberInput(v, (x) => (ok(x) ? set(x) : (act.toast(t('msg.needNumber')), act.edit({}))), id);
  const at = (i: number) => (v: number) => act.edit({ origin: u.origin.map((o, k) => (k === i ? v : o)) as unknown as Point3 });
  /** 고정한 링크에서는 못 바꾸는 칸 */
  const lock = <T extends HTMLElement>(el: T): T => {
    if (u.pinned) for (const x of [el, ...el.querySelectorAll('*')]) if (x instanceof HTMLInputElement || x instanceof HTMLSelectElement || x instanceof HTMLButtonElement) x.disabled = true;
    return el;
  };
  const btn = (text: string, run: () => void, id: string) => {
    const b = h('button', { class: 'lv-add', text, 'data-testid': id });
    b.addEventListener('click', run);
    return b;
  };
  const unit = h('select', { class: 'lsel', 'data-testid': 'link-unit' });
  const pt = 25.4 / 72;
  // PDF는 도면 축척으로 고른다
  const choices: readonly (readonly [string, number])[] = u.format === 'pdf' ? SCALES.map((n) => [`1:${n}`, n * pt] as const) : UNITS;
  const same = (mm: number) => Math.abs(mm - u.unit) < 1e-9 * u.unit;
  for (const [name, mm] of choices) unit.append(h('option', { value: mm, text: name, selected: same(mm) }));
  if (!choices.some(([, mm]) => same(mm))) unit.append(h('option', { value: u.unit, text: u.format === 'pdf' ? `1:${fmtS(u.unit / pt)}` : tf('underlay.unit.other', { mm: fmtS(u.unit) }), selected: true }));
  unit.addEventListener('change', () => {
    unit.blur();
    act.edit({ unit: Number(unit.value) });
  });
  /** 우리 모델: 크기와 단위가 정해져 있다 */
  const own = u.format === 'obm';
  const out: HTMLElement[] = [h('h3', { text: `${t('props.title')} — ${t('underlay.title')}` })];
  out.push(row(t('props.name'), textInput(u.name, (v) => v.trim() && act.edit({ name: v }), 'link-name')));
  out.push(row(t('underlay.file'), ro(u.fileName)));
  if (u.path) out.push(row(t('underlay.path'), ro(u.path), 'link-path'));
  const when = source.at ? ` · ${new Date(source.at).toLocaleString(lang() === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'short', timeStyle: 'short' })}` : '';
  out.push(row(t('underlay.source'), ro(t(source.held ? 'underlay.source.held' : `underlay.source.${source.state}`) + when), 'link-source'));
  const more = source.state === 'locked' ? btn(t('underlay.notice.allow'), act.unlock, 'link-allow') : source.state === 'noFolder' || source.state === 'none' ? btn(t('underlay.folder.choose'), act.chooseFolder, 'link-choose-folder') : null;
  out.push(h('div', { class: 'lvadd' }, btn(t('underlay.reload'), act.reload, 'link-reload'), ...(['same', 'changed'].includes(source.state) ? [btn(t('underlay.replace'), act.replace, 'link-replace')] : []), ...(more ? [more] : [])));
  if (status !== 'ready') out.push(h('div', { class: 'help warn', 'data-testid': 'link-status', text: t(`underlay.${status}`) }));
  out.push(h('div', { class: 'lvadd' }, lock(btn(t('op.move'), () => act.op('move'), 'link-move')), btn(t('op.copy'), () => act.op('copy'), 'link-copy'), lock(btn(t('op.rotate'), () => act.op('rotate'), 'link-rotate')), ...(own ? [] : [lock(btn(t('op.scale'), () => act.op('scale'), 'link-resize')), lock(btn(t('op.calibrate'), act.calibrate, 'link-calibrate'))]), btn(t(u.pinned ? 'underlay.unpin' : 'underlay.pin'), () => act.pin(!u.pinned), 'link-pin'), btn(t('underlay.fit'), act.fit, 'link-fit')));
  if (u.pinned) out.push(h('div', { class: 'help', 'data-testid': 'link-pinned', text: t('underlay.pinned') }));
  if (own) {
    out.push(sec(t('underlay.model')));
    const nest = h('select', { class: 'lsel', 'data-testid': 'link-attach' }, h('option', { value: '', text: t('underlay.overlay'), selected: !u.attach }), h('option', { value: '1', text: t('underlay.attach'), selected: !!u.attach }));
    nest.addEventListener('change', () => (nest.blur(), act.edit({ attach: !!nest.value })));
    out.push(row(t('underlay.nesting'), nest));
    out.push(help(t(u.attach ? 'underlay.attach.help' : 'underlay.overlay.help')));
    if ((g?.model?.count ?? 1) > 1) out.push(row(t('underlay.inside'), ro(tf('underlay.inside.n', { n: g!.model!.count - 1 })), 'link-inside'));
  }
  if (own || u.format === 'ifc') {
    const bind = lock(btn(t('underlay.bind'), act.bind, 'link-bind'));
    if (status !== 'ready') bind.disabled = true;
    out.push(h('div', { class: 'lvadd' }, bind));
  }
  if ((g?.pages ?? 1) > 1) {
    const page = h('select', { class: 'lsel', 'data-testid': 'link-page' });
    for (let i = 1; i <= g!.pages!; i++) page.append(h('option', { value: i, text: `${i} / ${g!.pages}`, selected: i === (u.page ?? 1) }));
    page.addEventListener('change', () => act.edit({ page: Number(page.value), hiddenLayers: [] }));
    out.push(row(t('underlay.page'), page));
  }
  out.push(row(t('param.part'), partSelect(q, u.part, t('underlay.part.always'), (part) => act.edit({ part }), 'link-part')));
  out.push(sec(t('group.constraints')));
  out.push(row(t('props.baseLevel'), levelSelect(q, u.levelId, (levelId) => act.edit({ levelId }), 'link-level', !!u.pinned)));
  out.push(...[row(t('underlay.x'), num(u.origin[0], at(0), 'link-x')), row(t('underlay.y'), num(u.origin[1], at(1), 'link-y')), row(t('underlay.z'), num(u.origin[2], at(2), 'link-z'))].map(lock));
  out.push(lock(row(t('underlay.angle'), num(u.angle, (angle) => act.edit({ angle }), 'link-angle'))));
  if (!own) out.push(...[row(t(u.format === 'pdf' ? 'underlay.paper' : 'underlay.unit'), unit), row(t('underlay.scale'), num(u.unit, (v) => act.edit({ unit: v }), 'link-scale', (v) => v > 0))].map(lock));
  if (!own) out.push(lock(checkbox(t(g?.solid ? 'underlay.yUp' : 'underlay.upright'), !!u.upright, (upright) => act.edit({ upright }), 'link-upright')));
  out.push(checkbox(t('underlay.show'), !u.hidden, (v) => act.edit({ hidden: !v }), 'link-show'));
  out.push(checkbox(t('underlay.colored'), !!u.colored, (colored) => act.edit({ colored }), 'link-colored'));
  if (g?.layers.length) {
    const off = new Set(u.hiddenLayers);
    const set = (names: string[]) => act.edit({ hiddenLayers: names });
    out.push(sec(tf('underlay.layers', { n: g.layers.length })));
    out.push(h('div', { class: 'lvadd' }, btn(t('underlay.all'), () => set([]), 'link-layers-all'), btn(t('underlay.none'), () => set(g.layers.map((l) => l.name)), 'link-layers-none')));
    const list = h('div', { class: 'layers', 'data-testid': 'link-layers' });
    for (const l of [...g.layers].sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))) {
      const box = h('input', { type: 'checkbox', 'data-testid': `link-layer-${l.name}` });
      box.checked = !off.has(l.name);
      box.addEventListener('change', () => {
        box.blur();
        set(box.checked ? [...off].filter((n) => n !== l.name) : [...off, l.name]);
      });
      const sw = h('i');
      sw.style.background = `#${onWhite(l.color).toString(16).padStart(6, '0')}`;
      list.append(h('label', { title: l.name }, box, sw, h('span', { text: l.name }), partSelect(q, u.layerParts?.[l.name], t('underlay.part.follow'), (p) => act.edit({ layerParts: { [l.name]: p } }), `link-layer-part-${l.name}`)));
    }
    out.push(list);
  }
  if (g) {
    const skipped = Object.entries(g.skipped);
    out.push(row(t('props.model'), ro(tf('underlay.edges', { n: g.arc.length.toLocaleString() })), 'link-edges'));
    if (skipped.length) out.push(h('div', { class: 'help', 'data-testid': 'link-skipped', text: tf('underlay.skipped', { list: skipped.map(([k, n]) => `${k} ${n}`).join(', ') }) }));
  }
  out.push(h('div', { class: 'lvadd' }, lock(btn(t('underlay.delete'), act.remove, 'link-delete'))));
  out.push(help(t('help.underlay')));
  return out;
}
