// 줄자 (결정사항 2026-12-29 (15)): 점을 찍으면 거리가 뜬다. 모델에 남지 않고, 스케치나 이동을 하던 중에도 하던 일을 멈추지 않고 쓴다.
// - 붙는 자리: 끝점 > 중간점·중심점·사분점 > 직각점 > 모서리와 줄눈 위 > 물체의 면 > 작업면
// - 면을 정면으로 보는 화면(평면도, 단면도, 입면도, 위에서 본 3D)에서는 보이는 면에서 잰다. 앞뒤로 떨어진 거리는 넣지 않는다.
// - 이어서 찍으면 합계도 보인다. 우클릭·Esc = 이번 것을 끝냄, 한 번 더 = 줄자를 끔.
import { edgePolyline, type ModelEdge } from '../geometry/modelEdges';
import { modelOsnaps } from '../geometry/osnap';
import type { Vec3 } from '../geometry/workPlane';
import { t, type TermKey } from '../i18n';
import { h } from './dom';
import { fmtS } from './format';
import type { ScreenPoint, Viewport } from './viewport';

export interface MeasureHost {
  readonly vp: Viewport;
  /** 보이는 모서리 (모델, 링크 파일, 스케치 선) */
  edges(): readonly ModelEdge[];
  /** 마우스 가까이의 링크 파일 모서리 */
  nearEdges(m: ScreenPoint): readonly ModelEdge[];
  points(): readonly Vec3[];
  /** 커서 밑의 표면 무늬의 줄눈: 가까운 선과 만나는 점 */
  joints?(e: PointerEvent): { readonly lines: readonly (readonly [Vec3, Vec3])[]; readonly points: readonly Vec3[] } | null;
  /** 커서 밑의 물체 표면 */
  surface(e: PointerEvent): Vec3 | null;
  /** 커서 밑의 작업면 */
  plane(e: PointerEvent): Vec3 | null;
  /** 정면으로 보고 있는 면의 법선. 아니면 null */
  facing(): Vec3 | null;
  ortho(): boolean;
  /** 켜짐과 안내가 바뀜 */
  changed(): void;
}

type Kind = 'end' | 'mid' | 'center' | 'quad' | 'perp' | 'near' | 'joint' | 'axis' | null;
export interface Spot {
  readonly p: Vec3;
  readonly kind: Kind;
}
const NAME: Record<Exclude<Kind, null>, TermKey> = { end: 'snap.end', mid: 'snap.mid', center: 'snap.center', quad: 'snap.quad', perp: 'snap.perp', near: 'snap.near', joint: 'snap.joint', axis: 'measure.axis' };
const PX = 11;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Vec3, d: Vec3, k: number): Vec3 => [a[0] + d[0] * k, a[1] + d[1] * k, a[2] + d[2] * k];

/** a에서 p까지. n이 있으면 그 방향(앞뒤)은 빼고 */
export function span(a: Vec3, p: Vec3, n: Vec3 | null): { readonly d: Vec3; readonly length: number } {
  const v = sub(p, a);
  const d = n ? along(v, n, -dot(v, n)) : v;
  return { d, length: Math.hypot(...d) };
}

export class MeasureTool {
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly box = h('div', { class: 'measure-box', 'data-testid': 'measure-box', hidden: true });
  private active = false;
  private pts: Vec3[] = [];
  /** 이번 것을 끝냈다: 다음 클릭은 새로 시작 */
  private closed = false;
  private cursor: Spot | null = null;
  private cache: { t: number; edges: readonly ModelEdge[]; spots: readonly { p: Vec3; kind: Kind }[] } | null = null;

  constructor(private readonly host: MeasureHost, private readonly parent: HTMLElement) {
    this.svg.classList.add('measure-layer');
    parent.append(this.svg, this.box);
    host.vp.onCamera(() => this.active && this.draw());
  }

  get on(): boolean {
    return this.active;
  }

  toggle(on = !this.active): void {
    if (on === this.active) return;
    this.active = on;
    this.pts = [];
    this.closed = false;
    this.cursor = this.cache = null;
    this.parent.classList.toggle('measuring', on);
    this.draw();
    this.host.changed();
  }

  hint(): string {
    return t(this.pts.length && !this.closed ? 'hint.measure.next' : 'hint.measure.first');
  }

  private spots() {
    const now = performance.now();
    if (!this.cache || now - this.cache.t > 1000) {
      const edges = this.host.edges();
      this.cache = {
        t: now,
        edges,
        spots: [...edges.flatMap((e) => [e.pts[0]!, e.pts.at(-1)!]).concat(this.host.points()).map((p) => ({ p, kind: 'end' as Kind })), ...edges.flatMap((e) => modelOsnaps(e))],
      };
    }
    return this.cache;
  }

  private spotAt(ev: PointerEvent): Spot | null {
    const { vp } = this.host;
    const m = vp.local(ev);
    const near = this.host.nearEdges(m);
    const { edges, spots } = this.spots();
    const fwd = vp.ray(ev).direction;
    const at = (p: Vec3) => vp.toScreen(p[0], p[1], p[2]);
    // 가장 가까운 것, 거의 같으면 앞에 있는 것
    let best: { s: Spot; d: number; z: number } | null = null;
    const take = (p: Vec3, kind: Kind, d: number) => {
      const z = p[0] * fwd.x + p[1] * fwd.y + p[2] * fwd.z;
      if (!best || d < best.d - 2 || (d < best.d + 2 && z < best.z)) best = { s: { p, kind }, d, z };
    };
    const done = () => (best as { s: Spot } | null)?.s ?? null;
    const extra = near.flatMap((e) => [{ p: e.pts[0]!, kind: 'end' as Kind }, { p: e.pts.at(-1)!, kind: 'end' as Kind }, ...modelOsnaps(e)]);
    const joints = this.host.joints?.(ev);
    extra.push(...(joints?.points ?? []).map((p) => ({ p, kind: 'joint' as Kind })));
    const lines = new Set((joints?.lines ?? []).map((pts): ModelEdge => ({ owner: 'joint', pts })));
    // 끝낸 측정의 점은 줄눈 옆에서는 잡지 않는다 (멀리서 잰 가운데가 가까이서 잴 가장자리를 가로챈다)
    const own = this.closed && lines.size ? [] : this.pts.map((p) => ({ p, kind: 'end' as Kind }));
    for (const only of [true, false]) {
      for (const s of [...spots, ...extra, ...own]) {
        if ((s.kind === 'end') !== only) continue;
        const q = at(s.p);
        const d = Math.hypot(q.x - m.x, q.y - m.y);
        if (d < PX) take(s.p, s.kind, d);
      }
      if (best) return done();
    }
    const last = this.closed ? undefined : this.pts.at(-1);
    const n = this.host.facing();
    const hits: { a: Vec3; b: Vec3; k: number; d: number; joint: boolean }[] = [];
    for (const e of [...edges, ...near, ...lines]) {
      const line = edgePolyline(e);
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!];
        const [p, q] = [at(a), at(b)];
        const [vx, vy] = [q.x - p.x, q.y - p.y];
        const k = Math.min(1, Math.max(0, ((m.x - p.x) * vx + (m.y - p.y) * vy) / (vx * vx + vy * vy || 1)));
        const d = Math.hypot(p.x + vx * k - m.x, p.y + vy * k - m.y);
        if (d < PX) hits.push({ a, b, k, d, joint: lines.has(e) });
      }
    }
    if (last) {
      for (const { a, b } of hits) {
        const v = span(a, b, n).d;
        const L2 = dot(v, v);
        if (L2 < 1e-6) continue;
        const k = dot(sub(last, a), v) / L2;
        if (k < -1e-9 || k > 1 + 1e-9) continue;
        const p = along(a, sub(b, a), k);
        const q = at(p);
        const d = Math.hypot(q.x - m.x, q.y - m.y);
        if (d < PX && span(last, p, n).length > 0.01) take(p, 'perp', d);
      }
      if (best) return done();
    }
    for (const x of hits) if (x.d < 7) take(along(x.a, sub(x.b, x.a), x.k), x.joint ? 'joint' : 'near', x.d);
    if (best) return done();
    const free = (n ? this.host.plane(ev) : null) ?? this.host.surface(ev) ?? this.host.plane(ev);
    if (last && this.host.ortho() !== ev.shiftKey) {
      // 앞 점에서 X·Y·Z 방향
      const s0 = at(last);
      const w = 100 * vp.worldPerPixel();
      let hit: { d: number; p: Vec3 } | null = null;
      for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) {
        const s1 = at(along(last, axis, w));
        const [vx, vy] = [s1.x - s0.x, s1.y - s0.y];
        const L = Math.hypot(vx, vy);
        if (L < 15) continue;
        const d = Math.abs((m.x - s0.x) * vy - (m.y - s0.y) * vx) / L;
        if (d < 7 && d < (hit?.d ?? Infinity)) hit = { d, p: along(last, axis, (((m.x - s0.x) * vx + (m.y - s0.y) * vy) / (L * L)) * w) };
      }
      if (hit) return { p: hit.p, kind: 'axis' };
    }
    return free && { p: free, kind: null };
  }

  pointerMove(ev: PointerEvent): void {
    this.cursor = this.spotAt(ev);
    this.draw();
  }

  pointerDown(ev: PointerEvent): void {
    const s = this.spotAt(ev);
    if (!s) return;
    if (this.closed) this.pts = [];
    this.closed = false;
    const last = this.pts.at(-1);
    const seg = last && span(last, s.p, this.host.facing());
    if (seg && seg.length < 0.005) return;
    // 보이는 면에서 잰 것은 그 면 위의 점으로 남겨야 뷰를 돌려도 숫자가 맞는다
    this.pts.push(last && seg ? along(last, seg.d, 1) : s.p);
    this.cursor = s;
    this.draw();
    this.host.changed();
  }

  /** 우클릭·Esc */
  back(): void {
    if (!this.pts.length || this.closed) return this.toggle(false);
    if (this.pts.length < 2) this.pts = [];
    else this.closed = true;
    this.draw();
    this.host.changed();
  }

  /** 도구가 쓴 글쇠면 true */
  keyDown(e: KeyboardEvent): boolean {
    if (e.key !== 'Escape' && e.key !== 'Enter') return false;
    if (e.key === 'Escape' || (this.pts.length && !this.closed)) this.back();
    return true;
  }

  private draw(): void {
    if (!this.active) {
      this.svg.replaceChildren();
      this.box.hidden = true;
      return;
    }
    const { vp } = this.host;
    const at = (p: Vec3) => vp.toScreen(p[0], p[1], p[2]);
    const n = this.host.facing();
    const tip = !this.closed && this.cursor && this.pts.length ? along(this.pts.at(-1)!, span(this.pts.at(-1)!, this.cursor.p, n).d, 1) : null;
    const live = tip && Math.hypot(...sub(tip, this.pts.at(-1)!)) > 0.005 ? tip : null; // 방금 찍은 자리면 앞에서 잰 숫자를 남긴다
    const chain = live ? [...this.pts, live] : this.pts;
    const f = (v: number) => v.toFixed(1);
    const out: string[] = [];
    const lens: number[] = [];
    for (let i = 1; i < chain.length; i++) {
      const [a, b] = [chain[i - 1]!, chain[i]!];
      const [p, q] = [at(a), at(b)];
      const L = Math.hypot(...sub(b, a));
      lens.push(L);
      out.push(`<path d="M${f(p.x)} ${f(p.y)}L${f(q.x)} ${f(q.y)}" class="halo"/><path d="M${f(p.x)} ${f(p.y)}L${f(q.x)} ${f(q.y)}" class="${live && i === chain.length - 1 ? 'live' : ''}"/>`);
      if (L > 0.005) out.push(`<text x="${f((p.x + q.x) / 2)}" y="${f((p.y + q.y) / 2 - 7)}">${fmtS(L)}</text>`);
    }
    for (const p of this.pts.map(at)) out.push(`<path d="M${f(p.x - 5)} ${f(p.y)}h10M${f(p.x)} ${f(p.y - 5)}v10"/>`);
    if (this.cursor) {
      const p = at(this.cursor.p);
      out.push(this.cursor.kind ? `<rect x="${f(p.x - 5)}" y="${f(p.y - 5)}" width="10" height="10"/><text class="snap" x="${f(p.x + 12)}" y="${f(p.y + 20)}">${t(NAME[this.cursor.kind])}</text>` : `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="2.5"/>`);
    }
    this.svg.innerHTML = out.join('');
    const d = chain.length > 1 ? sub(chain.at(-1)!, chain.at(-2)!) : null;
    this.box.hidden = !d;
    if (!d) return;
    const row = (k: string, v: string, id: string) => h('div', { 'data-testid': id }, h('span', { text: k }), h('b', { text: v }));
    this.box.replaceChildren(
      row(t('measure.length'), `${fmtS(lens.at(-1)!)} mm`, 'measure-length'),
      ...(['X', 'Y', 'Z'] as const).map((k, i) => row(k, fmtS(Math.abs(d[i]!)), `measure-${k}`)),
      ...(lens.length > 1 ? [row(t('measure.total'), `${fmtS(lens.reduce((a, b) => a + b, 0))} mm`, 'measure-total')] : []),
      ...(n ? [h('div', { class: 'note', text: t('measure.facing') })] : []),
    );
  }

  relabel(): void {
    this.draw();
  }
}
