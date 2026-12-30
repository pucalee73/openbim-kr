// 영역 묻기 (결정사항 2026-12-28 (10)): 화면에 사각형을 그리면 그 부분의 그림과 실제로 보이는 요소의 목록을 묶어 클로드에게 넘긴다.
// - 클로드 연결(MCP): region_get이 current()를 읽는다
// - 다른 대화창: [그림 복사](화면 전체 + 확대 + 요소 목록 한 장), [글 복사](ID, 좌표, 층 구성)
// 대화하는 동안만 쓰는 것이라 모델에 저장하지 않는다.
import * as THREE from 'three';
import { shown, stored, t, tf } from '../../i18n';
import type { GlobalId } from '../../model/globalId';
import { isColored } from '../../model/materials';
import { partName, storedPartName } from '../../model/parts';
import type { ModelQuery } from '../../model/query';
import { AIR, isHollow, type View } from '../../model/types';
import { h } from '../dom';
import { fmtS } from '../format';
import type { ModelView } from '../modelView';
import type { ScreenPoint, ScreenRect, Viewport } from '../viewport';
import { visibleIn, type Seen } from './visible';

export interface Shot {
  readonly theta: number;
  readonly phi: number;
  readonly target: THREE.Vector3;
  readonly halfHeight: number;
}

export interface RegionHost {
  readonly vp: Viewport;
  readonly model: ModelView;
  query(): ModelQuery;
  view(): View | undefined;
  camera(): Shot;
  /** 그 뷰를 열고 카메라를 그 자리로 */
  goTo(viewId: GlobalId, cam: Shot): void;
  linked(): boolean;
  toast(m: string): void;
  /** 그리는 중인지가 바뀜 (막대의 단추) */
  armed(on: boolean): void;
  /** 패밀리 편집기: 사각형 안의 형상 */
  family?(rect: ScreenRect): RegionFamily;
}

/** 넘기는 요소 하나 */
export interface RegionElement {
  readonly id: GlobalId;
  readonly name: string;
  readonly ifcClass: string;
  readonly type?: string;
  readonly level?: string;
  /** 문·창이 놓인 벽 */
  readonly host?: { readonly id: GlobalId; readonly name: string };
  /** 사각형 넓이에서 바로 보이는 비율 (%) */
  readonly sharePct: number;
  /** 유리 너머로 보이는 비율 (%) */
  readonly throughGlassPct?: number;
  /** 보이는 부분의 한 점 */
  readonly point?: readonly number[];
  readonly bbox: { readonly min: readonly number[]; readonly max: readonly number[] };
  /** 보이는 재료 */
  readonly visibleMaterials: readonly { readonly material: string; readonly finish?: string; readonly sharePct: number }[];
  /** 유형의 층 구성 (벽: 바깥 → 안, 바닥: 위 → 아래) */
  readonly layers?: readonly { readonly part: string; readonly material: string | null; readonly finish?: string; readonly thickness: number }[];
}

/** 패밀리 편집기에서 물을 때: 고치는 중인 패밀리와 사각형 안에 보이는 형상 */
export interface RegionFamily {
  readonly name: string;
  readonly category: string;
  readonly type: { readonly name: string; readonly values: unknown };
  readonly visibleForms: readonly { readonly id: GlobalId; readonly name: string; readonly sharePct: number }[];
  readonly params: unknown;
  readonly forms: unknown;
  readonly voids?: unknown;
  readonly nested?: unknown;
}

export interface RegionData {
  readonly view: { readonly id: GlobalId; readonly name: string; readonly viewType: string; readonly projection: 'parallel' | 'perspective'; readonly lookingTo: readonly number[]; readonly materialColors: boolean };
  readonly elements: readonly RegionElement[];
  readonly family?: RegionFamily;
  /** 목록에서 뺀 작은 것의 수 */
  readonly omitted: number;
}

interface Region {
  readonly viewId: GlobalId;
  readonly cam: Shot;
  readonly rect: ScreenRect;
  readonly size: readonly [number, number];
  /** 이 그림을 만들 때의 모델 */
  readonly doc: unknown;
  readonly data: RegionData;
  readonly whole: HTMLCanvasElement;
  readonly zoom: HTMLCanvasElement;
}

export interface CurrentRegion {
  readonly data: RegionData;
  readonly memo: string;
  /** PNG (base64) */
  readonly whole: string;
  readonly zoom: string;
  /** same = 그린 그대로, redrawn = 모델이 바뀌어 같은 자리를 다시 그림, old = 모델이 바뀌었지만 다른 뷰가 열려 있어 옛 그림 */
  readonly state: 'same' | 'redrawn' | 'old';
}

const MAX_ELEMENTS = 40;
/** 이보다 작은 사각형은 잘못 누른 것으로 본다 (px) */
const MIN_SIZE = 8;
const RED = '#e0264b';
const r1 = (v: number) => Math.round(v * 10) / 10;
const pct = (v: number) => Math.max(0.1, r1(v * 100));

export class RegionAsk {
  readonly panel = h('div', { class: 'region-panel', hidden: true, 'data-testid': 'region-panel' });
  private readonly box = h('div', { class: 'region-box', 'data-testid': 'region-box' });
  private readonly hint = h('div', { class: 'region-hint', 'data-testid': 'region-hint', hidden: true });
  private region: Region | null = null;
  private memo = '';
  private start: ScreenPoint | null = null;
  private on = false;

  constructor(private readonly host: RegionHost, root: HTMLElement) {
    const { vp } = host;
    this.box.style.display = 'none';
    vp.overlay.append(this.box);
    root.append(this.hint, this.panel);
    this.panel.addEventListener('keydown', (e) => e.stopPropagation());
    // 그리는 동안에는 다른 도구보다 먼저 받는다. 가운데 단추(팬·회전)와 휠은 그대로
    const c = vp.canvas;
    const first = (type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', f: (e: PointerEvent) => void) => c.addEventListener(type, (e) => {
      if (!this.on || vp.navigating || (type === 'pointerdown' && e.button === 1)) return;
      e.stopImmediatePropagation();
      f(e);
    }, { capture: true });
    first('pointerdown', (e) => {
      if (e.button === 2) return this.disarm();
      this.start = vp.local(e);
      c.setPointerCapture(e.pointerId);
    });
    first('pointermove', (e) => this.start && this.place(this.rectTo(e)));
    first('pointercancel', () => this.disarm());
    first('pointerup', (e) => {
      if (!this.start || e.button !== 0) return;
      const rect = this.rectTo(e);
      this.start = null;
      if (rect.x1 - rect.x0 < MIN_SIZE || rect.y1 - rect.y0 < MIN_SIZE) {
        this.box.style.display = 'none';
        return host.toast(t('region.toast.small'));
      }
      this.disarm();
      this.take(rect);
    });
    vp.onCamera(() => this.follow());
  }

  get has(): boolean {
    return !!this.region;
  }

  get armed(): boolean {
    return this.on;
  }

  /** 단추: 그리기 시작, 그리는 중이면 그만 */
  toggle(): void {
    if (this.on) return this.disarm();
    this.on = true;
    this.clear();
    this.hint.textContent = t('region.hint');
    this.hint.hidden = false;
    this.host.vp.canvas.closest('.viewport')?.classList.add('region-armed');
    this.host.armed(true);
  }

  disarm(): void {
    if (!this.on) return;
    this.on = false;
    this.start = null;
    this.hint.hidden = true;
    this.host.vp.canvas.closest('.viewport')?.classList.remove('region-armed');
    if (!this.region) this.box.style.display = 'none';
    this.host.armed(false);
  }

  clear(): void {
    this.region = null;
    this.memo = '';
    this.box.style.display = 'none';
    this.panel.hidden = true;
  }

  /** 다른 뷰를 열었거나 카메라가 움직였으면 사각형을 감춘다. 돌아오면 다시 보인다 */
  follow(): void {
    if (this.start || !this.region) return;
    const here = this.isHere(this.region);
    if (here) this.place(this.rectNow(this.region)!);
    else this.box.style.display = 'none';
    const back = this.panel.querySelector<HTMLElement>('[data-testid=region-back]');
    if (back) back.hidden = here;
  }

  relabel(): void {
    this.hint.textContent = t('region.hint');
    this.render();
  }

  render(): void {
    const r = this.region;
    this.panel.hidden = !r;
    if (!r) return;
    const q = this.host.query();
    const { elements } = r.data;
    const button = (key: 'copyImage' | 'copyText' | 'back', run: () => void, cls = '') => h('button', { class: `pbtn ${cls}`, text: t(`region.${key}`), title: t(`region.${key}.title`), 'data-testid': `region-${key}`, onclick: run });
    const memo = h('input', { type: 'text', class: 'region-memo', placeholder: t('region.memo'), 'data-testid': 'region-memo' });
    memo.value = this.memo;
    memo.addEventListener('input', () => (this.memo = memo.value));
    memo.addEventListener('keydown', (e) => (e.key === 'Escape' || e.key === 'Enter') && !e.isComposing && memo.blur());
    const { family } = r.data;
    const names = family?.visibleForms.length ? family.visibleForms.map((f) => shown(f.name)) : elements.map((e) => shown(q.get(e.id, 'element')?.name ?? e.name));
    this.panel.replaceChildren(
      h('div', { class: 'region-head' },
        h('b', { text: family?.visibleForms.length ? tf('region.forms', { n: family.visibleForms.length }) : elements.length ? tf('region.found', { n: elements.length + r.data.omitted }) : t('region.none'), 'data-testid': 'region-count' }),
        h('span', { class: 'region-names', text: names.join(', '), title: names.join('\n') }),
        h('button', { class: 'ibtn', text: '×', title: t('region.close'), 'aria-label': t('region.close'), 'data-testid': 'region-close', onclick: () => this.clear() })),
      memo,
      h('div', { class: 'region-foot' },
        h('span', { class: 'muted', text: t(this.host.linked() ? 'region.linked' : 'region.unlinked') }),
        button('back', () => this.host.goTo(r.viewId, r.cam)),
        button('copyText', () => void this.copyText()),
        button('copyImage', () => void this.copyImage(), this.host.linked() ? '' : 'primary')),
    );
    this.follow();
  }

  /** 클로드가 읽을 영역. 그린 뒤 모델이 바뀌었으면 같은 자리를 다시 그린다. 사용자 화면은 그대로 */
  current(): CurrentRegion | null {
    let r = this.region;
    if (!r) return null;
    let state: CurrentRegion['state'] = 'same';
    if (r.doc !== this.host.query().doc) {
      const again = this.again(r);
      state = again ? 'redrawn' : 'old';
      if (again) {
        this.region = r = again;
        // 메모를 쓰는 중이면 칸을 새로 만들지 않는다
        if (!this.panel.contains(document.activeElement)) this.render();
      }
    }
    return { data: r.data, memo: this.memo, whole: png(marked(r)), zoom: png(r.zoom), state };
  }

  /** 지금 창 크기에서의 사각형. 투시는 창의 비율에 따라 화각이 달라져 크기가 바뀌면 되살리지 않는다 */
  private rectNow(r: Region): ScreenRect | null {
    const { vp } = this.host;
    const [w, h] = r.size;
    if (vp.width === w && vp.height === h) return r.rect;
    if (r.data.view.projection === 'perspective') return null;
    const k = vp.height / h;
    const x = (v: number) => vp.width / 2 + (v - w / 2) * k;
    return { x0: x(r.rect.x0), x1: x(r.rect.x1), y0: r.rect.y0 * k, y1: r.rect.y1 * k };
  }

  private isHere(r: Region): boolean {
    const c = this.host.camera();
    const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
    return this.host.view()?.id === r.viewId && !!this.rectNow(r) && near(c.theta, r.cam.theta, 1e-6) && near(c.phi, r.cam.phi, 1e-6) && near(c.halfHeight, r.cam.halfHeight, r.cam.halfHeight * 1e-6) && c.target.distanceTo(r.cam.target) <= r.cam.halfHeight * 1e-5;
  }

  private again(r: Region): Region | null {
    const { vp } = this.host;
    const rect = this.rectNow(r);
    if (this.host.view()?.id !== r.viewId || !rect) return null;
    const now = this.host.camera();
    const set = (c: Shot) => {
      Object.assign(vp.view, { theta: c.theta, phi: c.phi, halfHeight: c.halfHeight });
      vp.view.target.copy(c.target);
      vp.updateCamera();
    };
    try {
      set(r.cam);
      return this.measure(rect);
    } finally {
      set(now);
    }
  }

  private take(rect: ScreenRect): void {
    this.region = this.measure(rect);
    this.memo = '';
    this.render();
    if (this.region) this.panel.querySelector<HTMLInputElement>('.region-memo')?.focus({ preventScroll: true });
    else this.box.style.display = 'none';
  }

  private measure(rect: ScreenRect): Region | null {
    const { vp, model } = this.host;
    const q = this.host.query();
    const v = this.host.view();
    if (!v) return null;
    const whole = vp.picture();
    const zoom = vp.picture(rect);
    const seen = visibleIn(vp, model.visibleMeshes(), rect, (m, f) => f === AIR || ((m && q.get(m, 'material')?.transparency) || 0) > 0);
    const dir = new THREE.Vector3();
    vp.camera.getWorldDirection(dir);
    const data: RegionData = {
      view: { id: v.id, name: v.name, viewType: v.viewType, projection: vp.isPerspective ? 'perspective' : 'parallel', lookingTo: dir.toArray().map((x) => Math.round(x * 100) / 100 + 0), materialColors: isColored(v) },
      elements: seen.slice(0, MAX_ELEMENTS).map((s) => this.describe(s, q)),
      omitted: Math.max(0, seen.length - MAX_ELEMENTS),
      ...(this.host.family ? { family: this.host.family(rect) } : {}),
    };
    return { viewId: v.id, cam: this.host.camera(), rect, size: [vp.width, vp.height], doc: q.doc, data, whole, zoom };
  }

  private describe(s: Seen, q: ModelQuery): RegionElement {
    const el = q.get(s.id, 'element')!;
    const type = q.typeOf(el.id);
    const host = q.relatingOf('hosts', el.id).map((id) => q.get(id, 'element')).find((x) => x);
    const box = this.host.model.boundsOf(el.id);
    const point = (p: THREE.Vector3) => p.toArray().map(r1);
    const name = (id: GlobalId | null | undefined) => (id && q.get(id, 'material')?.name) || null;
    const finish = (id: GlobalId | undefined) => (id && q.get(id, 'finish')?.name) || undefined;
    const layers = type?.layers?.map((l) => {
      const f = finish(l.finish);
      const m = isHollow(l) ? (l.air ? '공기' : '비움') : (name(l.material) ?? name(q.defaultMaterial(l.part)));
      return { part: storedPartName(q, l.part), material: m, ...(f ? { finish: f } : {}), thickness: l.thickness };
    });
    const level = q.levelOf(el.id)?.name;
    return {
      id: el.id,
      name: el.name,
      ifcClass: el.ifcClass,
      ...(type ? { type: type.name } : {}),
      ...(level ? { level } : {}),
      ...(host ? { host: { id: host.id, name: host.name } } : {}),
      sharePct: s.share ? pct(s.share) : 0,
      ...(s.through ? { throughGlassPct: pct(s.through) } : {}),
      ...(s.at ? { point: point(s.at) } : {}),
      bbox: { min: point(box.min), max: point(box.max) },
      visibleMaterials: s.cuts.map((c) => {
        const f = c.finish === AIR ? undefined : finish(c.finish);
        return { material: c.finish === AIR ? '공기' : (name(c.material) ?? stored('region.text.noMaterial')), ...(f ? { finish: f } : {}), sharePct: pct(c.share) };
      }),
      ...(layers ? { layers } : {}),
    };
  }

  private rectTo(e: PointerEvent): ScreenRect {
    const { vp } = this.host;
    const s = this.start!;
    const p = vp.local(e);
    const x = Math.min(vp.width, Math.max(0, p.x));
    const y = Math.min(vp.height, Math.max(0, p.y));
    return { x0: Math.min(s.x, x), y0: Math.min(s.y, y), x1: Math.max(s.x, x), y1: Math.max(s.y, y) };
  }

  private place(r: ScreenRect): void {
    Object.assign(this.box.style, { display: 'block', left: `${r.x0}px`, top: `${r.y0}px`, width: `${r.x1 - r.x0}px`, height: `${r.y1 - r.y0}px` });
  }

  // ── 복사 ──
  /** 화면의 언어로 쓴 글: 다른 대화창에 붙여 넣는 것 */
  private lines(r: Region): string[] {
    const { data } = r;
    const size = (b: RegionElement['bbox']) => b.max.map((v, i) => fmtS(Math.round(v - b.min[i]!))).join(' × ');
    const xyz = (p: readonly number[]) => p.map((v) => fmtS(Math.round(v))).join(', ');
    const with_ = (m: string | null, f?: string) => [m && shown(m), f && shown(f)].filter(Boolean).join(' ');
    // 층 구성은 유형마다 처음 한 번만
    const told = new Set<string>();
    const first = (e: RegionElement) => !!e.layers && !told.has(e.type!) && !!told.add(e.type!);
    return data.elements.map((e, i) => [
      `${i + 1}. ${shown(e.name)}${e.type && e.type !== e.name ? ` · ${shown(e.type)}` : ''}${e.level ? ` · ${shown(e.level)}` : ''} · ${[...(e.sharePct ? [`${e.sharePct}%`] : []), ...(e.throughGlassPct ? [`${t('region.text.through')} ${e.throughGlassPct}%`] : [])].join(' + ')}`,
      `   ${t('region.text.seen')}: ${e.visibleMaterials.map((m) => with_(m.material, m.finish)).join(', ')} | ${t('region.text.size')}: ${size(e.bbox)}${e.host ? ` | ${t('region.text.host')}: ${shown(e.host.name)}` : ''}`,
      ...(first(e) ? [`   ${t('region.text.layers')}: ${e.layers!.map((l) => `${with_(l.material, l.finish) || shown(l.part)} ${fmtS(l.thickness)}`).join(' / ')}`] : []),
      // 편집기의 미리보기 요소는 임시라 ID가 뜻이 없다
      ...(e.point ? [`   ${t('region.text.point')}: ${xyz(e.point)}${data.family ? '' : ` | ID ${e.id}`}`] : data.family ? [''] : [`   ID ${e.id}`]),
    ].join('\n'));
  }

  private heading(r: Region): string[] {
    const q = this.host.query();
    return [
      `BIMBLY · ${shown(q.project().name)} · ${shown(r.data.view.name)}`,
      ...(this.memo.trim() ? [`${t('region.text.memo')}: ${this.memo.trim()}`] : []),
      ...(r.data.family?.visibleForms.length ? [`${t('region.text.forms')}: ${r.data.family.visibleForms.map((f) => `${shown(f.name)} ${f.sharePct}%`).join(', ')}`] : []),
      r.data.elements.length ? tf('region.text.count', { n: r.data.elements.length }) : t('region.none'),
    ];
  }

  private async copyText(): Promise<void> {
    const r = this.fresh();
    if (!r) return;
    const text = [...this.heading(r), ...this.lines(r), ...(r.data.omitted ? [tf('region.text.omitted', { n: r.data.omitted })] : [])].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.host.toast(t('region.toast.text'));
    } catch {
      save(new Blob([text], { type: 'text/plain' }), 'bimbly-region.txt');
      this.host.toast(t('region.toast.saved'));
    }
  }

  private async copyImage(): Promise<void> {
    const r = this.fresh();
    if (!r) return;
    const sheet = this.sheet(r);
    const blob = new Promise<Blob>((ok, no) => sheet.toBlob((b) => (b ? ok(b) : no(new Error('png'))), 'image/png'));
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      this.host.toast(t('region.toast.image'));
    } catch {
      save(await blob, 'bimbly-region.png');
      this.host.toast(t('region.toast.saved'));
    }
  }

  /** 복사할 때도 지금 모델로 */
  private fresh(): Region | null {
    this.current();
    return this.region;
  }

  /** 한 장으로: 왼쪽 화면 전체(사각형 표시), 오른쪽 확대, 아래 요소 목록 */
  private sheet(r: Region): HTMLCanvasElement {
    const [W, pad, gap] = [1800, 24, 20];
    const half = (W - pad * 2 - gap) / 2;
    const whole = marked(r);
    const fit = (c: HTMLCanvasElement) => {
      const k = Math.min(half / c.width, 640 / c.height);
      return [c.width * k, c.height * k] as const;
    };
    const [a, b] = [fit(whole), fit(r.zoom)];
    const top = 118;
    const picH = Math.max(a[1], b[1]);
    const out = document.createElement('canvas');
    const g = out.getContext('2d')!;
    const font = (size: number, bold = false) => `${bold ? '600 ' : ''}${size}px system-ui, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", sans-serif`;
    // 좌표와 ID는 글 복사에만: 그림에서 읽으면 틀리기 쉽다
    g.font = font(18);
    const items = this.lines(r).map((x) => x.split('\n').slice(0, -1).flatMap((y) => wrap(g, y, half)));
    // 두 단으로. 절반을 넘기는 요소부터 오른쪽
    const total = items.reduce((n, x) => n + x.length, 0);
    const columns: [string[], string[]] = [[], []];
    let used = 0;
    for (const x of items) {
      columns[total > 12 && used >= total / 2 ? 1 : 0].push(...x);
      used += x.length;
    }
    if (r.data.omitted) columns[1].push(tf('region.text.omitted', { n: r.data.omitted }));
    out.width = W;
    out.height = Math.ceil(top + picH + 34 + Math.max(...columns.map((x) => x.length)) * 26 + pad);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, out.height);
    g.fillStyle = '#1e2328';
    g.textBaseline = 'top';
    const [title, ...rest] = this.heading(r);
    g.font = font(22, true);
    g.fillText(title!, pad, pad, W - pad * 2);
    g.font = font(20);
    g.fillText(wrap(g, rest.join('  |  '), W - pad * 2)[0]!, pad, pad + 32);
    g.fillStyle = '#5c6670';
    g.font = font(16);
    g.fillText(t('region.sheet.whole'), pad, top - 24);
    g.fillText(t('region.sheet.zoom'), pad + half + gap, top - 24);
    g.imageSmoothingQuality = 'high';
    g.drawImage(whole, pad, top, ...a);
    g.drawImage(r.zoom, pad + half + gap, top, ...b);
    g.lineWidth = 1;
    g.strokeStyle = '#c5ccd3';
    g.strokeRect(pad, top, ...a);
    g.lineWidth = 3;
    g.strokeStyle = RED;
    g.strokeRect(pad + half + gap, top, ...b);
    g.fillStyle = '#1e2328';
    columns.forEach((c, k) => c.forEach((x, i) => {
      g.font = font(18, /^\d+\. /.test(x));
      g.fillText(x, pad + k * (half + gap), top + picH + 24 + i * 26, half);
    }));
    return out;
  }
}

/** 화면 전체 그림에 사각형을 그려 넣은 것 */
function marked(r: Region): HTMLCanvasElement {
  const out = document.createElement('canvas');
  const k = Math.min(1, 1600 / r.whole.width);
  [out.width, out.height] = [Math.round(r.whole.width * k), Math.round(r.whole.height * k)];
  const g = out.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(r.whole, 0, 0, out.width, out.height);
  const s = out.width / r.size[0];
  g.strokeStyle = RED;
  g.lineWidth = Math.max(2, 2.5 * s);
  g.strokeRect(r.rect.x0 * s, r.rect.y0 * s, (r.rect.x1 - r.rect.x0) * s, (r.rect.y1 - r.rect.y0) * s);
  return out;
}

function png(c: HTMLCanvasElement): string {
  const k = Math.min(1, 1400 / Math.max(c.width, c.height));
  let from = c;
  if (k < 1) {
    from = document.createElement('canvas');
    [from.width, from.height] = [Math.round(c.width * k), Math.round(c.height * k)];
    const g = from.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, from.width, from.height);
  }
  return from.toDataURL('image/png').split(',')[1]!;
}

/** 폭에 맞춰 줄을 나눈다. 이어지는 줄은 들여 쓴다 */
function wrap(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/(?<= )/)) {
    if (line.trim() && g.measureText(line + word).width > width) {
      out.push(line);
      line = '      ';
    }
    line += word;
  }
  return [...out, line];
}

function save(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
