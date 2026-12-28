// 뷰 조절 막대 (화면 아래, 레빗의 "뷰 컨트롤 막대"): 열린 뷰를 어떻게 보일지 정하는 단추들. 단추마다 단축키가 있으면 툴팁에 적는다.
// 묶음: 표시 방식(재료 색) | 표시 필터(요소 구분) | 임시 숨기기·분리 | 이 뷰에서 숨기기 | 영역 묻기. 새 표시 설정은 첫 묶음에 더한다.
// 표시 필터: 모두 보일 때 하나를 누르면 그것만, 그 뒤로는 누를 때마다 더하고 뺀다. 다 빼거나 다 더하면 다시 모두.
import { t, tf } from '../i18n';
import type { TermKey } from '../i18n';
import { isColored } from '../model/materials';
import type { PartRole, View } from '../model/types';
import { h, icon } from './dom';
import { VIEW_ICONS } from './icons';

export interface ViewBarActions {
  /** 열린 뷰의 속성 바꾸기 */
  change(c: { showParts?: PartRole[] | null; dimOthers?: boolean; colored?: boolean }): void;
  /** 모든 선을 가늘게 보기 */
  thinLines(): void;
  /** 요소 구분 더하기와 고치기 */
  editParts(): void;
  /** 사각형을 그려 클로드에게 묻기 */
  askRegion(): void;
  /** 임시로 숨기기 · 고른 것만 남기기 · 끝내기 · 숨긴 상태를 뷰에 저장 */
  hideTemp(): void;
  isolate(): void;
  endTemp(): void;
  keepTemp(): void;
  /** 뷰에 저장되는 숨기기 · 숨긴 것 표시 · 해제 */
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
  private readonly hideView = iconButton(VIEW_ICONS.hideInView, 'view.hideInView.title', 'view-hide-in-view');
  private readonly reveal = iconButton(VIEW_ICONS.reveal, 'view.reveal.title', 'view-reveal');
  private readonly unhideView = iconButton(VIEW_ICONS.unhideInView, 'view.unhideInView.title', 'view-unhide-in-view');
  private readonly region = h('button', { class: 'vb-icon vb-region', title: t('view.region.title'), 'aria-label': t('view.region'), 'data-testid': 'view-region' }, h('span', { text: t('view.region') }));
  private colored = false;
  private show: readonly PartRole[] | null = null;
  private dimmed = false;
  readonly el: HTMLElement;

  constructor(private readonly act: ViewBarActions) {
    const on = (b: HTMLElement, f: () => void) => b.addEventListener('click', () => (b.blur(), f()));
    on(this.color, () => act.change({ colored: !this.colored }));
    on(this.thin, () => act.thinLines());
    on(this.all, () => this.show && act.change({ showParts: null }));
    on(this.dim, () => act.change({ dimOthers: !this.dimmed }));
    on(this.add, () => act.editParts());
    on(this.hide, () => act.hideTemp());
    on(this.isolate, () => act.isolate());
    on(this.end, () => act.endTemp());
    on(this.keep, () => act.keepTemp());
    on(this.hideView, () => act.hideInView());
    on(this.reveal, () => act.reveal());
    on(this.unhideView, () => act.unhideInView());
    this.region.prepend(icon(VIEW_ICONS.region));
    on(this.region, () => act.askRegion());
    const group = (cls: string, ...x: HTMLElement[]) => h('div', { class: `vb-group ${cls}` }, ...x);
    const cap = (k: TermKey) => h('span', { class: 'vb-cap', text: t(k) });
    this.el = h('div', { class: 'view-bar', 'data-testid': 'view-bar' },
      group('vb-look', this.color, this.thin),
      group('vb-parts', this.all, this.parts, this.add, this.dim),
      group('vb-temp', cap('view.group.temp'), this.hide, this.isolate, this.end, this.keep),
      group('vb-kept', cap('view.group.kept'), this.hideView, this.reveal, this.unhideView),
      group('vb-ask', this.region));
  }

  /** 구분을 더하거나 이름을 바꾸면 단추를 다시 만든다 */
  private syncParts(parts: readonly (readonly [PartRole, string])[]): void {
    const key = JSON.stringify(parts);
    if (key === this.chipKey) return;
    this.chipKey = key;
    this.chips = parts.map(([p, text]) => {
      const b = h('button', { class: `part-chip part-${p}`, text, title: `${text} — ${t('part.bar.title')}`, 'data-testid': `part-${p}` });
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
    this.all.classList.toggle('on', !this.show);
    for (const [p, b] of this.chips) b.classList.toggle('on', !!this.show?.includes(p));
    this.dim.classList.toggle('on', this.dimmed);
    this.dim.style.display = this.show ? '' : 'none';
  }
}
