// 왼쪽 도킹 영역: [속성]과 [프로젝트 탐색기]. 배치를 사용자가 바꾼다(결정사항 2026-12-21 (5)).
// - 위아래로 나란히(가운데 경계를 끌어 크기 조절) 또는 탭으로 겹치기
// - 위아래 순서 바꾸기
// - 오른쪽 가장자리를 끌어 폭 조절
// 배치는 이 브라우저에 기억한다(모델과 무관한 화면 설정).
import { t } from '../i18n';
import { h, icon, setTitle } from './dom';

export type DockLayout = 'stack' | 'tabs';
interface DockState {
  layout: DockLayout;
  /** 위쪽 칸 (stack) / 앞쪽 탭 (tabs) */
  first: 'props' | 'browser';
  /** stack: 위쪽 칸 비율 0.15~0.85 */
  ratio: number;
  /** 폭 (px) */
  width: number;
  /** tabs: 지금 탭 */
  tab: 'props' | 'browser';
}

const KEY = 'openbim-kr.dock';
const DEFAULT: DockState = { layout: 'stack', first: 'props', ratio: 0.62, width: 280, tab: 'props' };
/** 폭의 한도. 창이 좁으면 화면의 60%까지만 보인다 (style.css) */
const [MIN_WIDTH, MAX_WIDTH] = [220, 900];

const ICON_STACK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2" width="12" height="12" rx="1"/><path d="M2 8h12"/></svg>';
const ICON_TABS = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2 5h5V3h7v11H2z"/><path d="M7 5h7"/></svg>';
const ICON_SWAP = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M5 2v11M2 10l3 3 3-3M11 14V3M8 6l3-3 3 3"/></svg>';

export class Dock {
  readonly el: HTMLElement;
  private state: DockState;
  private readonly panes: Record<'props' | 'browser', { head: HTMLElement; body: HTMLElement; wrap: HTMLElement }>;
  private readonly splitter: HTMLElement;
  private readonly tabBar: HTMLElement;
  private readonly edge: HTMLElement;

  constructor(propsBody: HTMLElement, browserBody: HTMLElement) {
    this.state = load();
    const pane = (key: 'props' | 'browser', body: HTMLElement) => {
      const head = h('div', { class: 'pane-head', 'data-testid': `pane-head-${key}` }, h('span', { text: t(key === 'props' ? 'dock.props' : 'dock.browser') }));
      const wrap = h('section', { class: `pane pane-${key}`, 'data-testid': `pane-${key}` }, head, body);
      return { head, body, wrap };
    };
    this.panes = { props: pane('props', propsBody), browser: pane('browser', browserBody) };
    // 배치 단추: 탭/나란히, 순서 바꾸기 (각 칸 머리에)
    for (const key of ['props', 'browser'] as const) {
      const tools = h('span', { class: 'pane-tools' });
      tools.append(this.button('dock-layout', () => this.setLayout(this.state.layout === 'stack' ? 'tabs' : 'stack')), this.button('dock-swap', () => this.swap()));
      this.panes[key].head.append(tools);
    }
    this.splitter = h('div', { class: 'dock-split', 'data-testid': 'dock-split', title: t('dock.split') });
    this.splitter.addEventListener('pointerdown', (e) => this.dragSplit(e));
    this.tabBar = h('div', { class: 'dock-tabbar', 'data-testid': 'dock-tabs' });
    this.edge = h('div', { class: 'dock-edge', 'data-testid': 'dock-edge', title: t('dock.width') });
    this.edge.addEventListener('pointerdown', (e) => this.dragWidth(e));
    this.edge.addEventListener('dblclick', () => {
      this.state.width = DEFAULT.width;
      this.save();
    });
    this.el = h('aside', { class: 'dock', 'data-testid': 'dock' });
    this.render();
  }

  get layout(): DockLayout {
    return this.state.layout;
  }

  /** 탭 배치에서 그 칸을 앞으로 (예: 요소를 고르면 속성) */
  show(key: 'props' | 'browser'): void {
    if (this.state.layout !== 'tabs' || this.state.tab === key) return;
    this.state.tab = key;
    this.render();
  }

  setLayout(layout: DockLayout): void {
    this.state.layout = layout;
    this.save();
  }

  swap(): void {
    this.state.first = this.state.first === 'props' ? 'browser' : 'props';
    this.state.tab = this.state.first;
    this.save();
  }

  private button(id: 'dock-layout' | 'dock-swap', on: () => void): HTMLElement {
    const b = h('button', { class: 'pane-btn', 'data-testid': id });
    b.addEventListener('click', on);
    b.dataset.kind = id;
    return b;
  }

  private save(): void {
    this.store();
    this.render();
  }

  private store(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch {
      // 저장소를 못 쓰면 이번만
    }
  }

  private render(): void {
    const s = this.state;
    this.applyWidth();
    const order = s.first === 'props' ? (['props', 'browser'] as const) : (['browser', 'props'] as const);
    for (const b of this.el.querySelectorAll<HTMLElement>('.pane-btn')) this.decorate(b);
    for (const key of order) for (const b of this.panes[key].head.querySelectorAll<HTMLElement>('.pane-btn')) this.decorate(b);
    this.el.className = `dock dock-${s.layout}`; // 'tabs'만 쓰면 리본 .tabs 스타일과 겹침
    if (s.layout === 'stack') {
      const [a, b] = order;
      this.panes[a].wrap.style.flex = `${s.ratio} 1 0`;
      this.panes[b].wrap.style.flex = `${1 - s.ratio} 1 0`;
      for (const k of order) this.panes[k].wrap.hidden = false;
      this.el.replaceChildren(this.panes[a].wrap, this.splitter, this.panes[b].wrap, this.edge);
    } else {
      this.tabBar.replaceChildren(
        ...order.map((k) => {
          const tab = h('button', { class: `dock-tab${s.tab === k ? ' on' : ''}`, 'data-testid': `dock-tab-${k}`, text: t(k === 'props' ? 'dock.props' : 'dock.browser') });
          tab.addEventListener('click', () => {
            s.tab = k;
            this.save();
          });
          return tab;
        }),
        h('span', { class: 'pane-tools' }, ...this.toolsFor()),
      );
      for (const k of order) {
        this.panes[k].wrap.hidden = s.tab !== k;
        this.panes[k].wrap.style.flex = '1 1 0';
      }
      this.el.replaceChildren(this.tabBar, ...order.map((k) => this.panes[k].wrap), this.edge);
    }
  }

  private toolsFor(): HTMLElement[] {
    const a = this.button('dock-layout', () => this.setLayout('stack'));
    const b = this.button('dock-swap', () => this.swap());
    this.decorate(a);
    this.decorate(b);
    return [a, b];
  }

  private decorate(b: HTMLElement): void {
    const layoutBtn = b.dataset.kind === 'dock-layout';
    b.replaceChildren(icon(layoutBtn ? (this.state.layout === 'stack' ? ICON_TABS : ICON_STACK) : ICON_SWAP));
    setTitle(b, t(layoutBtn ? (this.state.layout === 'stack' ? 'dock.toTabs' : 'dock.toStack') : 'dock.swap'));
  }

  private applyWidth(): void {
    document.documentElement.style.setProperty('--dock-width', `${this.state.width}px`);
  }

  private dragWidth(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const left = this.el.getBoundingClientRect().left;
    const off = this.el.getBoundingClientRect().right - e.clientX;
    this.edge.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      this.state.width = Math.round(Math.min(MAX_WIDTH, window.innerWidth * 0.6, Math.max(MIN_WIDTH, ev.clientX + off - left)));
      this.applyWidth();
    };
    const up = () => {
      this.edge.removeEventListener('pointermove', move);
      this.edge.removeEventListener('pointerup', up);
      this.edge.removeEventListener('pointercancel', up);
      this.store(); // 다시 그리면 가장자리가 새로 붙어 더블클릭이 끊긴다
    };
    this.edge.addEventListener('pointermove', move);
    this.edge.addEventListener('pointerup', up);
    this.edge.addEventListener('pointercancel', up);
  }

  private dragSplit(e: PointerEvent): void {
    e.preventDefault();
    const rect = this.el.getBoundingClientRect();
    this.splitter.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      this.state.ratio = Math.min(0.85, Math.max(0.15, (ev.clientY - rect.top) / rect.height));
      // 크기만 바꾼다 (다시 그리면 경계 요소가 다시 붙으며 끌기가 끊김)
      const [a, b] = this.state.first === 'props' ? (['props', 'browser'] as const) : (['browser', 'props'] as const);
      this.panes[a].wrap.style.flex = `${this.state.ratio} 1 0`;
      this.panes[b].wrap.style.flex = `${1 - this.state.ratio} 1 0`;
    };
    const up = () => {
      this.splitter.removeEventListener('pointermove', move);
      this.splitter.removeEventListener('pointerup', up);
      this.save();
    };
    this.splitter.addEventListener('pointermove', move);
    this.splitter.addEventListener('pointerup', up);
  }
}

function load(): DockState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<DockState> | null;
    if (s && (s.layout === 'stack' || s.layout === 'tabs')) return { ...DEFAULT, ...s };
  } catch {
    // 무시
  }
  return { ...DEFAULT };
}
