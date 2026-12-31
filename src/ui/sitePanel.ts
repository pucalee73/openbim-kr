// 대지 창: 대지경계선, 정북 방향 높이 제한의 숫자, 변마다의 도로, 넘은 요소들 (결정사항 2026-12-31 (5))
import rules from '../knowledge/setbackRules.json';
import { t, tf, shown } from '../i18n';
import type { GlobalId } from '../model/globalId';
import { loopArea, profileToLoop } from '../model/profile';
import type { SetbackSide, Site, SiteSetback } from '../model/types';
import { calc } from './calc';
import { h } from './dom';
import { fmtS } from './format';
import { lotOf, setbackOf, type SiteOver } from './siteView';
import type { Viewport } from './viewport';

export interface SitePanelHost {
  readonly vp: Viewport;
  site(): Site | undefined;
  draw(): void;
  removeBoundary(): void;
  /** null = 높이 제한을 끈다 */
  setback(c: Partial<Omit<SiteSetback, 'base'>> & { base?: number | null } | null): void;
  sides(s: SetbackSide[]): void;
  nameOf(id: GlobalId): string;
  select(id: GlobalId): void;
  changed(): void;
}
const LAWS = rules as unknown as readonly { id: string; steps: [number, number][]; ratio: number }[];
const m = (mm: number) => String(Math.round(mm) / 1000);

export class SitePanel {
  private readonly box = h('div', { class: 'sh-box', 'data-testid': 'site-box', hidden: true });
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private over: readonly SiteOver[] = [];
  private active = false;

  constructor(private readonly host: SitePanelHost, parent: HTMLElement) {
    this.svg.classList.add('sh-layer');
    parent.append(this.svg, this.box);
    this.box.addEventListener('keydown', (e) => {
      const el = document.activeElement as HTMLElement | null;
      if (e.key === 'Escape' && el?.tagName === 'BUTTON') this.toggle(false);
      if (e.key === 'Enter' && el?.tagName === 'BUTTON') return;
      if (e.key === 'Enter' || e.key === 'Escape') el?.blur();
      e.stopPropagation();
    });
    host.vp.onCamera(() => this.active && this.labels());
  }

  get on(): boolean {
    return this.active;
  }

  toggle(on = !this.active): void {
    if (on === this.active) return;
    this.active = on;
    this.box.hidden = !on;
    this.render();
    this.host.changed();
  }

  setOver(o: readonly SiteOver[]): void {
    this.over = o;
    this.render();
  }

  render(): void {
    this.labels();
    if (!this.active) return;
    if (this.box.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT') (document.activeElement as HTMLElement).blur();
    const { host } = this;
    const site = host.site();
    const s = site?.setback;
    const btn = (text: string, id: string, f: () => void, cls = 'pbtn') => h('button', { class: cls, text, 'data-testid': id, onclick: f });
    const row = (label: string, ...x: HTMLElement[]) => h('div', { class: 'sh-row' }, h('span', { text: label }), ...x);
    const num = (v: number, id: string, lo: number, hi: number, f: (v: number) => void, text = fmtS(v)) => {
      const el = h('input', { type: 'text', autocomplete: 'off', value: text, 'data-testid': id });
      el.addEventListener('change', () => {
        const x = calc(el.value);
        x >= lo && x <= hi ? x !== v && f(x) : (el.value = text);
      });
      return el;
    };
    const out: HTMLElement[] = [h('div', { class: 'sh-head' }, h('b', { text: t('site') }), h('button', { class: 'ibtn', text: '×', title: t('sunHours.close'), 'aria-label': t('sunHours.close'), 'data-testid': 'site-close', onclick: () => this.toggle(false) }))];
    if (!site?.boundary) {
      out.push(h('p', { class: 'sh-empty', text: t('site.empty') }), h('div', { class: 'sh-foot' }, btn(t('site.draw'), 'site-draw', () => host.draw(), 'pbtn primary')));
      this.box.replaceChildren(...out);
      return;
    }
    out.push(row(t('site.area'), h('b', { 'data-testid': 'site-area', text: `${(Math.abs(loopArea(profileToLoop(site.boundary))) / 1e6).toFixed(2)} m²` })), h('div', { class: 'sh-foot' }, btn(t('site.edit'), 'site-edit', () => host.draw()), btn(t('site.remove'), 'site-remove', () => host.removeBoundary())));
    const chip = (text: string, id: string, on: boolean, f: () => void) => h('button', { class: `part-chip${on ? ' on' : ''}`, text, 'data-testid': id, onclick: f });
    out.push(h('div', { class: 'site-head' }, h('b', { text: t(s?.south ? 'site.setbackSouth' : 'site.setback') }), h('span', {}, chip(t('sun.shade.none'), 'site-off', !s, () => s && host.setback(null)), chip(t('site.on'), 'site-on', !!s && !s.hidden, () => host.setback({ hidden: false })), chip(t('site.hide'), 'site-hide', !!s?.hidden, () => host.setback({ hidden: true })))));
    if (s) {
      const law = h('select', { 'data-testid': 'site-rule' }, ...LAWS.map((r) => h('option', { value: r.id, text: t(`site.rule.${r.id}` as 'site.rule.2026-11') })));
      law.value = s.rule;
      law.addEventListener('change', () => { const r = LAWS.find((x) => x.id === law.value)!; host.setback({ rule: r.id, steps: r.steps, ratio: r.ratio }); });
      const dir = h('select', { 'data-testid': 'site-dir' }, h('option', { value: '', text: t('site.north') }), h('option', { value: '1', text: t('site.south') }));
      dir.value = s.south ? '1' : '';
      dir.addEventListener('change', () => host.setback({ south: !!dir.value }));
      out.push(row(t('site.rule'), law), row(t('site.dir'), dir));
      s.steps.forEach(([top, d], i) => out.push(row(i ? tf('site.step', { from: m(s.steps[i - 1]![0]), to: m(top) }) : tf('site.stepFirst', { to: m(top) }), num(d, `site-step-${i}`, 0, 1e5, (v) => host.setback({ steps: s.steps.map((x, k) => (k === i ? [x[0], v] : x)) })))));
      out.push(row(tf('site.above', { from: m(s.steps.at(-1)?.[0] ?? 0) }), num(s.ratio, 'site-ratio', 0.01, 10, (v) => host.setback({ ratio: v }), String(s.ratio))));
      out.push(row(t('site.base'), num(s.base ?? site.ground ?? 0, 'site-base', -1e6, 1e6, (v) => host.setback({ base: v }))));
      out.push(h('p', { class: 'site-help', text: t('site.base.help') }));
      const facing = setbackOf(site)?.facing ?? [];
      const sides = site.boundarySides ?? [];
      const put = (edge: number, c: Partial<SetbackSide>) => {
        const cur: SetbackSide = { ...(sides.find((x) => x.edge === edge) ?? { edge }), ...c };
        const next: SetbackSide = { edge, ...(cur.beyond ? { beyond: cur.beyond } : {}), ...(cur.exempt ? { exempt: true } : {}) };
        host.sides([...sides.filter((x) => x.edge !== edge), ...(next.beyond || next.exempt ? [next] : [])].sort((a, b) => a.edge - b.edge));
      };
      out.push(h('div', { class: 'site-head' }, h('b', { text: t('site.sides') })), h('p', { class: 'site-help', text: t('site.sides.help') }));
      for (const e of facing) {
        const side = sides.find((x) => x.edge === e);
        const no = h('input', { type: 'checkbox', checked: !!side?.exempt, 'data-testid': `site-exempt-${e}` });
        no.addEventListener('change', () => put(e, { exempt: no.checked }));
        out.push(h('div', { class: 'sh-row' }, h('i', { class: 'site-no', text: String(e + 1) }), h('span', { text: t('site.beyond') }), num(side?.beyond ?? 0, `site-beyond-${e}`, 0, 1e6, (v) => put(e, { beyond: v })), h('label', {}, no, h('span', { text: t('site.exempt') }))));
      }
      if (site.trueNorth === undefined) out.push(h('p', { class: 'sh-warn', 'data-testid': 'site-warn', text: `${t('sunHours.noNorth')} ${t('sunHours.setSite')}` }));
      out.push(h('div', { class: 'site-head' }, h('b', { text: t('site.over') }), h('span', { 'data-testid': 'site-over', class: this.over.length ? 'no' : 'ok', text: this.over.length ? tf('site.overCount', { n: this.over.length }) : `${t('site.overNone')} ✓` })));
      for (const o of this.over.slice(0, 30)) out.push(h('button', { class: 'site-over', 'data-testid': 'site-over-item', onclick: () => host.select(o.id) }, h('span', { text: shown(host.nameOf(o.id)) }), h('span', { text: tf('site.overBy', { h: fmtS(Math.round(o.height)), d: fmtS(Math.round(o.short)) }) })));
      out.push(h('p', { class: 'sh-note' }, h('span', { text: t(`site.basis.${s.rule}` as 'site.basis.2026-11') }), h('span', { text: t('site.note') })));
    }
    this.box.replaceChildren(...out);
  }

  /** 북쪽을 보는 변의 번호 */
  private labels(): void {
    const site = this.host.site();
    const lot = this.active && site?.setback ? lotOf(site) : null;
    if (!lot) return void (this.svg.innerHTML = '');
    const facing = new Set(setbackOf(site)?.facing);
    const loop = profileToLoop(site!.boundary!);
    this.svg.innerHTML = loop.map((p, i) => {
      if (!facing.has(i)) return '';
      const q = loop[(i + 1) % loop.length]!;
      const s = this.host.vp.toScreen((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, site!.ground ?? 0);
      return `<g class="site-label" transform="translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})"><circle r="9"/><text y="4">${i + 1}</text></g>`;
    }).join('');
  }
}
