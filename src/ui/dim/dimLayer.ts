// 열린 뷰의 치수를 화면 위에 그리고, 클릭해 고르고, 끌어서 치수선을 옮긴다. 놓는 중의 미리보기도 여기서 그린다.
import { dimensionLayout, isDrawing, layoutMarks, sideOf, viewScale, type DimensionMark, type DrawingView } from '../../model/dimension';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import type { Dimension, DimensionType, Point2, View } from '../../model/types';
import { roundTo } from '../format';
import type { Viewport } from '../viewport';
import { BUNDLED_FONT, drawDimension } from './dimDraw';

export interface DimLayerHost {
  readonly vp: Viewport;
  query(): ModelQuery;
  readonly registry: ParameterRegistry;
  view(): View | undefined;
  selected(): GlobalId | null;
  interactive(): boolean;
  select(id: GlobalId): void;
  move(id: GlobalId, through: Point2): void;
}

/** 놓는 중에 보여 줄 것 */
export interface DimDraft {
  readonly marks: readonly DimensionMark[];
  readonly hover: DimensionMark | null;
  readonly dir: Point2;
  readonly through: Point2 | null;
  readonly type: DimensionType;
}

const INK = '#20262c';
const BLUE = '#1f6fd1';
const RED = '#c0392b';

export class DimLayer {
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private html = '';
  private drag: { d: Dimension; x: number; y: number; grab: Point2; through: Point2 | null } | null = null;
  draft: DimDraft | null = null;

  constructor(private readonly host: DimLayerHost) {
    this.svg.classList.add('dim-layer');
    this.svg.dataset.testid = 'dim-layer';
    host.vp.overlay.prepend(this.svg);
    host.vp.onRender(() => this.render());
    // 글꼴을 다 읽으면 글자 폭을 다시 잰다
    document.fonts?.addEventListener('loadingdone', () => ((this.html = ''), host.vp.requestRender()));
    this.svg.addEventListener('pointerdown', (e) => this.down(e));
    this.svg.addEventListener('wheel', (e) => host.vp.forwardWheel(e), { passive: false });
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', () => this.up());
  }

  get dragging(): boolean {
    return !!this.drag?.through;
  }
  cancel(): void {
    this.drag = null;
    this.host.vp.requestRender();
  }
  /** 도구가 켜지면 곧바로 클릭을 통과시킨다 */
  sync(): void {
    this.svg.classList.toggle('off', !this.host.interactive());
  }

  /** 화면의 자리 → 뷰의 2D 좌표 */
  at(ev: { clientX: number; clientY: number }): Point2 | null {
    const v = this.host.view();
    if (!isDrawing(v)) return null;
    const side = sideOf(v);
    if (!side) {
      const p = this.host.vp.planePoint(ev, 0);
      return p && [p.x, p.y];
    }
    const { origin: o } = this.host.vp.ray(ev);
    return [o.x * side.u[0] + o.y * side.u[1], o.z];
  }
  private screen(v: DrawingView): (p: Point2) => readonly [number, number] {
    const side = sideOf(v);
    return (p) => {
      const s = side ? this.host.vp.toScreen(side.u[0] * p[0], side.u[1] * p[0], p[1]) : this.host.vp.toScreen(p[0], p[1], 0);
      return [s.x, s.y];
    };
  }

  private down(e: PointerEvent): void {
    const el = (e.target as Element).closest<SVGElement>('[data-id]');
    if (e.button !== 0 || !el || !this.host.interactive()) return;
    e.preventDefault();
    e.stopPropagation();
    const id = el.dataset.id as GlobalId;
    this.host.select(id);
    const d = this.host.query().get(id, 'dimension');
    const grab = this.at(e);
    if (d && grab) this.drag = { d, x: e.clientX, y: e.clientY, grab, through: null };
  }
  private move(e: PointerEvent): void {
    const g = this.drag;
    if (!g || (!g.through && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 3)) return;
    const p = this.at(e);
    if (!p) return;
    g.through = [roundTo(g.d.through[0] + p[0] - g.grab[0], 0), roundTo(g.d.through[1] + p[1] - g.grab[1], 0)];
    this.host.vp.requestRender();
  }
  private up(): void {
    const g = this.drag;
    this.drag = null;
    if (g?.through) this.host.move(g.d.id, g.through);
  }

  private render(): void {
    this.sync();
    const v = this.host.view();
    const html = isDrawing(v) ? this.draw(v) : '';
    if (html === this.html) return;
    this.html = html;
    this.svg.innerHTML = html;
  }

  private draw(v: DrawingView): string {
    const q = this.host.query();
    const to = this.screen(v);
    const mm = viewScale(v) / this.host.vp.worldPerPixel();
    let out = '';
    for (const d of q.all('dimension')) {
      if (d.viewId !== v.id) continue;
      const type = q.get(d.typeId, 'dimensionType');
      if (!type) continue;
      const on = d.id === this.host.selected();
      const l = dimensionLayout(this.drag?.d.id === d.id && this.drag.through ? { ...d, through: this.drag.through } : d, q, this.host.registry);
      if (!l) {
        // 재던 자리를 찾지 못한다: 지우거나 다시 그을 수 있게 자리만 알린다
        const [x, y] = to(d.through);
        out += `<g data-id="${d.id}" data-testid="dim-broken" class="dim"><rect x="${x - 9}" y="${y - 9}" width="18" height="18" rx="3" fill="#fff" stroke="${RED}" stroke-width="${on ? 2.4 : 1.4}"/><text x="${x}" y="${y + 5}" text-anchor="middle" fill="${RED}" style="font:700 14px &quot;${BUNDLED_FONT}&quot;, sans-serif">?</text></g>`;
        continue;
      }
      const g = drawDimension(l, type, to, mm, on ? BLUE : INK);
      const [a, b] = g.line;
      out += `<g data-id="${d.id}" data-testid="dimension" class="dim${on ? ' on' : ''}">${g.svg}<path class="hit" d="M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}"/></g>`;
    }
    const t = this.draft;
    if (t) {
      const line = (m: DimensionMark, w: number) => {
        // 레벨과 참조 평면은 끝이 없다: 화면 너비만큼
        const long = Math.hypot(m.seg[1][0] - m.seg[0][0], m.seg[1][1] - m.seg[0][1]) < 1;
        const far = 3 * this.host.vp.worldPerPixel() * (this.host.vp.width + this.host.vp.height);
        const mid = t.through ?? m.p;
        const [p, r] = !m.dir ? [to(m.p), to(m.p)] : long ? [-far, far].map((k) => ((s) => to([m.p[0] + m.dir![0] * (s + k), m.p[1] + m.dir![1] * (s + k)]))((mid[0] - m.p[0]) * m.dir![0] + (mid[1] - m.p[1]) * m.dir![1])) : m.seg.map(to);
        return m.dir ? `<path d="M${p![0]} ${p![1]}L${r![0]} ${r![1]}" stroke="${BLUE}" stroke-width="${w}" fill="none"/>` : `<circle cx="${p![0]}" cy="${p![1]}" r="${w + 2}" fill="none" stroke="${BLUE}" stroke-width="1.6"/>`;
      };
      out += '<g data-testid="dim-draft">' + t.marks.map((m) => line(m, 2)).join('') + (t.hover ? line(t.hover, 4) : '');
      const l = t.through && t.marks.length > 1 ? layoutMarks(t.marks.map((m) => (m.dir && m.seg[0][0] === m.seg[1][0] && m.seg[0][1] === m.seg[1][1] ? { ...m, seg: [t.through!, t.through!] as const } : m)), t.dir, t.through) : null;
      if (l) out += drawDimension(l, t.type, to, mm, BLUE).svg;
      out += '</g>';
    }
    return out;
  }
}
