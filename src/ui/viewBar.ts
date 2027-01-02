// 뷰 조절 막대 (화면 아래, 레빗의 "뷰 컨트롤 막대"): 열린 뷰를 어떻게 보일지 정하는 단추들. 단추마다 단축키가 있으면 툴팁에 적는다.
// 묶음: 표시 방식(재료 색, 모서리 선, 와이어프레임, 재료 해치) | 표시 필터(요소 구분) | 임시 숨기기·분리 | 이 뷰에서 숨기기 | 영역 묻기. 새 표시 설정은 첫 묶음에 더한다.
// 표시 필터: 모두 보일 때 하나를 누르면 그것만, 그 뒤로는 누를 때마다 더하고 뺀다. 다 빼거나 다 더하면 다시 모두.
import { t, tf } from '../i18n';
import type { TermKey } from '../i18n';
import { isColored } from '../model/materials';
import type { PartRole, Site, View } from '../model/types';
import { h, icon } from './dom';
import { SunPanel, type SunActions } from './sunPanel';
import { VIEW_ICONS } from './icons';
import { calc } from './calc';
import { fmtS } from './format';
import { GRID_RANGE, type GridSettings } from './gridPlane';

export interface ViewBarActions {
  /** 열린 뷰의 속성 바꾸기 */
  change(c: { showParts?: PartRole[] | null; dimOthers?: boolean; colored?: boolean; hideEdges?: boolean; wireframe?: boolean; hideHatch?: boolean }): void;
  /** 태양빛과 그림자. 없으면 단추도 없다 (패밀리 편집기) */
  readonly sun?: SunActions;
  /** 모든 선을 가늘게 보기 */
  thinLines(): void;
  /** 요소 구분 더하기와 고치기 */
  editParts(): void;
  /** 작업 기준면의 그리드: 지금 뷰에서 켜고 끄기, 간격과 진하기 */
  grid(change: { on?: boolean; spacing?: number; ink?: number }): void;
  /** 줄자 */
  measure(): void;
  /** 일조시간 분석. 없으면 단추도 없다 (패밀리 편집기) */
  sunHours?(): void;
  /** 사각형을 그려 클로드에게 묻기 */
  askRegion(): void;
  /** 임시로 숨기기 · 고른 것만 남기기 · 끝내기 · 숨긴 상태를 뷰에 저장 */
  hideTemp(): void;
  isolate(): void;
  endTemp(): void;
  keepTemp(): void;
  /** 뷰에 저장되는 숨기기 · 숨긴 것 표시 · 해제 */
  /** 고른 선만 숨기기: 도구 켜고 끄기 */
  hideLines(): void;
  hideInView(): void;
  reveal(): void;
  unhideInView(): void;
}

export interface HideState {
  /** 임시로 숨긴 개수 */
  readonly temp: number;
  /** 뷰에 저장된 숨긴 개수 */
  readonly kept: number;
  readonly revealing: boolean;
  /** 숨길 것을 골랐는가 */
  readonly targets: boolean;
  /** 뷰에서 숨긴 것을 골랐는가 (숨긴 것을 표시하는 동안) */
  readonly keptTargets: boolean;
}

const chip = (cls: string, text: TermKey, title: TermKey, id: string) => h('button', { class: `part-chip ${cls}`, text: t(text), title: t(title), 'data-testid': id });

function iconButton(svg: string, title: TermKey, id: string): HTMLButtonElement & { count: HTMLElement } {
  const count = h('span', { class: 'n' });
  const b = h('button', { class: 'vb-icon', title: t(title), 'aria-label': t(title), 'data-testid': id });
  b.innerHTML = svg;
  b.append(count);
  return Object.assign(b, { count });
}

export class ViewBar {
  private readonly color = chip('part-color', 'view.colored', 'view.colored.title', 'view-colored');
  private readonly edges = iconButton(VIEW_ICONS.edges, 'view.edges.title', 'view-edges');
  private readonly hatch = iconButton(VIEW_ICONS.hatch, 'view.hatch.title', 'view-hatch');
  private readonly wire = iconButton(VIEW_ICONS.wireframe, 'view.wire.title', 'view-wire');
  private readonly sunBtn = iconButton(VIEW_ICONS.sun, 'view.sun.title', 'view-sun');
  private readonly sunMore = h('button', { class: 'vb-icon vb-more', title: t('view.sun.more'), 'aria-label': t('view.sun.more'), 'data-testid': 'view-sun-more', text: '▴' });
  readonly sunPanel: SunPanel | null;
  private readonly thin = iconButton(VIEW_ICONS.thinLines, 'view.thin.title', 'view-thin');
  private readonly all = chip('', 'part.all', 'part.bar.all', 'part-all');
  private chips: readonly (readonly [PartRole, HTMLButtonElement])[] = [];
  private chipKey = '';
  /** 구분들과 [+]가 놓이는 자리 */
  private readonly parts = h('div', { class: 'vb-chips' });
  private readonly add = chip('part-add', 'part.add', 'part.add.title', 'part-add');
  private readonly dim = chip('part-dim', 'part.bar.dim', 'part.bar.dimTitle', 'part-dim');
  private readonly hide = iconButton(VIEW_ICONS.hideTemp, 'view.hide.title', 'view-hide');
  private readonly isolate = iconButton(VIEW_ICONS.isolate, 'view.isolate.title', 'view-isolate');
  private readonly end = iconButton(VIEW_ICONS.endTemp, 'view.unhide.title', 'view-unhide');
  private readonly keep = iconButton(VIEW_ICONS.keepTemp, 'view.keep.title', 'view-keep');
  private readonly lines = iconButton(VIEW_ICONS.hideLines, 'view.hideLines.title', 'view-hide-lines');
  private readonly hideView = iconButton(VIEW_ICONS.hideInView, 'view.hideInView.title', 'view-hide-in-view');
  private readonly reveal = iconButton(VIEW_ICONS.reveal, 'view.reveal.title', 'view-reveal');
  private readonly unhideView = iconButton(VIEW_ICONS.unhideInView, 'view.unhideInView.title', 'view-unhide-in-view');
  private readonly region = h('button', { class: 'vb-icon vb-region', title: t('view.region.title'), 'aria-label': t('view.region'), 'data-testid': 'view-region' }, h('span', { text: t('view.region') }));
  private readonly grid = iconButton(VIEW_ICONS.grid, 'view.grid.title', 'view-grid');
  private readonly gridMore = h('button', { class: 'vb-icon vb-more', title: t('view.grid.more'), 'aria-label': t('view.grid.more'), 'data-testid': 'view-grid-more', text: '▴' });
  private readonly spacing = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'data-testid': 'grid-spacing' });
  private readonly ink = h('input', { type: 'range', min: GRID_RANGE.ink[0], max: GRID_RANGE.ink[1], step: 1, 'data-testid': 'grid-ink' });
  private readonly pop: HTMLElement;
  private gridOn = false;
  private spacingNow = 0;
  private readonly measure = h('button', { class: 'vb-icon vb-measure', title: t('view.measure.title'), 'aria-label': t('view.measure'), 'data-testid': 'view-measure' }, h('span', { text: t('view.measure') }));
  private readonly hours = iconButton(VIEW_ICONS.sunHours, 'view.sunHours.title', 'view-sun-hours');
  private colored = false;
  private edgesOff = false;
  private show: readonly PartRole[] | null = null;
  private dimmed = false;
  readonly el: HTMLElement;

  /** @param prefix data-testid 앞에 붙는 것 (패밀리 편집기의 막대) */
  constructor(private readonly act: ViewBarActions, private readonly prefix = '') {
    const on = (b: HTMLElement, f: () => void) => b.addEventListener('click', () => (b.blur(), f()));
    on(this.color, () => act.change({ colored: !this.colored }));
    on(this.edges, () => act.change({ hideEdges: !this.edgesOff }));
    on(this.hatch, () => act.change({ hideHatch: this.hatch.classList.contains('on') }));
    on(this.wire, () => act.change({ wireframe: !this.wire.classList.contains('on') }));
    this.sunPanel = act.sun ? new SunPanel(act.sun) : null;
    on(this.sunBtn, () => act.sun?.change({ shade: this.sunBtn.classList.contains('on') ? 'none' : 'shadow' }));
    on(this.sunMore, () => this.sunPanel?.open(!this.sunPanel.isOpen));
    on(this.thin, () => act.thinLines());
    on(this.all, () => this.show && act.change({ showParts: null }));
    on(this.dim, () => act.change({ dimOthers: !this.dimmed }));
    on(this.add, () => act.editParts());
    on(this.hide, () => act.hideTemp());
    on(this.isolate, () => act.isolate());
    on(this.end, () => act.endTemp());
    on(this.keep, () => act.keepTemp());
    on(this.lines, () => act.hideLines());
    on(this.hideView, () => act.hideInView());
    on(this.reveal, () => act.reveal());
    on(this.unhideView, () => act.unhideInView());
    this.region.prepend(icon(VIEW_ICONS.region));
    on(this.region, () => act.askRegion());
    this.grid.setAttribute('aria-label', t('view.grid'));
    this.measure.prepend(icon(VIEW_ICONS.measure));
    on(this.measure, () => act.measure());
    on(this.hours, () => act.sunHours?.());
    on(this.grid, () => act.grid({ on: !this.gridOn }));
    const presets = [100, 300, 500, 1000, 5000].map((v) => {
      const b = h('button', { class: 'part-chip', text: String(v), 'data-testid': `grid-${v}` });
      on(b, () => act.grid({ spacing: v, on: true }));
      return b;
    });
    this.pop = h('div', { class: 'vb-pop', 'data-testid': 'grid-pop', hidden: true },
      h('label', {}, h('span', { text: t('view.grid.spacing') }), this.spacing), h('div', { class: 'vb-presets' }, ...presets),
      h('label', {}, h('span', { text: t('view.grid.ink') }), this.ink));
    on(this.gridMore, () => (this.pop.hidden = !this.pop.hidden));
    document.addEventListener('pointerdown', (e) => {
      if (!this.pop.hidden && !this.pop.contains(e.target as Node) && !this.gridMore.contains(e.target as Node)) this.pop.hidden = true;
      if (this.sunPanel?.isOpen && (e.target as HTMLElement).closest('.view-bar') && !this.sunPanel.el.contains(e.target as Node) && !this.sunMore.contains(e.target as Node) && !this.sunBtn.contains(e.target as Node)) this.sunPanel.open(false);
    }, { capture: true });
    this.spacing.addEventListener('change', () => {
      const v = calc(this.spacing.value);
      if (v >= GRID_RANGE.spacing[0] && v <= GRID_RANGE.spacing[1]) act.grid({ spacing: v, on: true });
      this.spacing.value = fmtS(this.spacingNow);
    });
    this.pop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.spacing.blur();
      if (e.key === 'Escape') (this.pop.hidden = true), (document.activeElement as HTMLElement | null)?.blur();
      e.stopPropagation();
    });
    this.ink.addEventListener('input', () => act.grid({ ink: Number(this.ink.value), on: true }));
    this.ink.addEventListener('change', () => this.ink.blur());
    const group = (cls: string, ...x: HTMLElement[]) => h('div', { class: `vb-group ${cls}` }, ...x);
    const cap = (k: TermKey) => h('span', { class: 'vb-cap', text: t(k) });
    this.el = h('div', { class: 'view-bar', 'data-testid': 'view-bar' },
      group('vb-look', this.color, this.edges, this.wire, ...(act.sun ? [this.hatch] : []), this.thin, ...(this.sunPanel ? [h('span', { class: 'vb-grid' }, this.sunBtn, this.sunMore, this.sunPanel.el)] : []), h('span', { class: 'vb-grid' }, this.grid, this.gridMore, this.pop)),
      group('vb-parts', this.all, this.parts, this.add, this.dim),
      group('vb-temp', cap('view.group.temp'), this.hide, this.isolate, this.end, this.keep),
      group('vb-kept', cap('view.group.kept'), this.hideView, this.reveal, this.unhideView, this.lines),
      group('vb-ask', this.measure, ...(act.sunHours ? [this.hours] : []), this.region));
    if (prefix) for (const x of [this.el, ...this.el.querySelectorAll<HTMLElement>('[data-testid]')]) x.dataset.testid = prefix + x.dataset.testid;
  }

  /** 구분을 더하거나 이름을 바꾸면 단추를 다시 만든다 */
  private syncParts(parts: readonly (readonly [PartRole, string])[]): void {
    const key = JSON.stringify(parts);
    if (key === this.chipKey) return;
    this.chipKey = key;
    this.chips = parts.map(([p, text]) => {
      const b = h('button', { class: `part-chip part-${p}`, text, title: `${text} — ${t('part.bar.title')}`, 'data-testid': `${this.prefix}part-${p}` });
      b.addEventListener('click', () => {
        b.blur();
        const cur = this.show ?? [];
        this.act.change({ showParts: cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p] });
      });
      return [p, b] as const;
    });
    this.parts.replaceChildren(...this.chips.map(([, b]) => b));
  }

  setRegion(on: boolean): void {
    this.region.classList.toggle('on', on);
  }

  setHideLines(on: boolean, count: number): void {
    this.lines.classList.toggle('on', on);
    this.lines.count.textContent = count ? String(count) : '';
  }

  setSunHours(on: boolean): void {
    this.hours.classList.toggle('on', on);
  }

  setMeasure(on: boolean): void {
    this.measure.classList.toggle('on', on);
  }

  setGrid(on: boolean, set: GridSettings): void {
    this.gridOn = on;
    this.grid.classList.toggle('on', on);
    this.spacingNow = set.spacing;
    if (document.activeElement !== this.spacing) this.spacing.value = fmtS(set.spacing);
    if (document.activeElement !== this.ink) this.ink.value = String(set.ink);
  }

  setSun(v: View | undefined, site: Site | undefined): void {
    this.sunBtn.classList.toggle('on', !!v?.shade);
    this.sunPanel?.update(v, site);
  }

  setThin(on: boolean): void {
    this.thin.classList.toggle('on', on);
  }

  sync(v: View | undefined, s: HideState, parts: readonly (readonly [PartRole, string])[]): void {
    this.syncParts(parts);
    this.hide.disabled = this.isolate.disabled = this.hideView.disabled = !s.targets;
    this.end.disabled = this.keep.disabled = !s.temp;
    this.end.classList.toggle('on', s.temp > 0);
    this.end.count.textContent = s.temp ? String(s.temp) : '';
    this.reveal.disabled = !s.kept && !s.revealing;
    this.reveal.classList.toggle('on', s.revealing);
    this.reveal.count.textContent = s.kept ? String(s.kept) : '';
    this.reveal.title = s.kept ? tf('view.reveal.titleWith', { n: s.kept }) : t('view.reveal.title');
    this.unhideView.disabled = !s.keptTargets;
    this.show = v?.showParts ?? null;
    this.dimmed = !!v?.dimOthers;
    this.colored = isColored(v);
    this.color.classList.toggle('on', this.colored);
    this.edgesOff = !!v?.hideEdges;
    this.edges.classList.toggle('on', !this.edgesOff);
    this.wire.classList.toggle('on', !!v?.wireframe);
    // 잘린 면을 채우는 뷰에서만
    const cut = (v?.viewType === 'plan' || v?.viewType === 'section') && !v.wireframe;
    this.hatch.disabled = !cut;
    this.hatch.classList.toggle('on', cut && !v.hideHatch);
    this.edges.disabled = this.sunBtn.disabled = !!v?.wireframe; // 면이 없어 켜고 끌 것이 없다
    this.all.classList.toggle('on', !this.show);
    for (const [p, b] of this.chips) b.classList.toggle('on', !!this.show?.includes(p));
    this.dim.classList.toggle('on', this.dimmed);
    this.dim.style.display = this.show ? '' : 'none';
  }
}
