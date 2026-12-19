// 박스 선택 (레빗과 같음): 왼쪽 → 오른쪽으로 끌면 "윈도우"(완전히 들어간 것만),
// 오른쪽 → 왼쪽이면 "크로싱"(걸친 것까지). 크로싱 상자는 점선.
import type { ScreenPoint, Viewport } from './viewport';

export interface BoxResult {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** true = 크로싱(걸친 것도), false = 윈도우(완전히 안) */
  readonly crossing: boolean;
  /** 시작할 때 Ctrl/⌘ — 기존 선택에 더하기 */
  readonly additive: boolean;
}

export class BoxSelect {
  private readonly el: HTMLDivElement;
  private start: (ScreenPoint & { additive: boolean }) | null = null;
  private cur: ScreenPoint | null = null;

  constructor(private readonly vp: Viewport) {
    this.el = document.createElement('div');
    this.el.className = 'select-box';
    this.el.dataset.testid = 'select-box';
    vp.overlay.append(this.el);
  }

  get active(): boolean {
    return this.start !== null;
  }

  begin(ev: PointerEvent): void {
    this.start = { ...this.vp.local(ev), additive: ev.ctrlKey || ev.metaKey };
    this.cur = null;
  }

  move(ev: PointerEvent): void {
    if (!this.start) return;
    this.cur = this.vp.local(ev);
    const s = this.start;
    const c = this.cur;
    if (Math.hypot(c.x - s.x, c.y - s.y) < 4) return;
    this.el.style.display = 'block';
    this.el.classList.toggle('crossing', c.x < s.x);
    this.el.style.left = `${Math.min(s.x, c.x)}px`;
    this.el.style.top = `${Math.min(s.y, c.y)}px`;
    this.el.style.width = `${Math.abs(c.x - s.x)}px`;
    this.el.style.height = `${Math.abs(c.y - s.y)}px`;
  }

  /** 끝. 거의 움직이지 않았으면 null (= 빈 곳 클릭) */
  end(ev: PointerEvent): BoxResult | null {
    const s = this.start;
    this.start = null;
    this.el.style.display = 'none';
    if (!s) return null;
    const c = this.vp.local(ev);
    if (Math.hypot(c.x - s.x, c.y - s.y) < 4) return null;
    return { x0: Math.min(s.x, c.x), y0: Math.min(s.y, c.y), x1: Math.max(s.x, c.x), y1: Math.max(s.y, c.y), crossing: c.x < s.x, additive: s.additive };
  }

  cancel(): void {
    this.start = null;
    this.el.style.display = 'none';
  }
}

const inside = (b: BoxResult, p: ScreenPoint) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;

function segHitsBox(b: BoxResult, p: ScreenPoint, q: ScreenPoint): boolean {
  if (inside(b, p) || inside(b, q)) return true;
  // 선분이 상자 네 변 중 하나와 교차하는가
  const edges: [ScreenPoint, ScreenPoint][] = [
    [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }],
    [{ x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }],
    [{ x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }],
    [{ x: b.x0, y: b.y1 }, { x: b.x0, y: b.y0 }],
  ];
  const o = (a: ScreenPoint, c: ScreenPoint, d: ScreenPoint) => (c.x - a.x) * (d.y - a.y) - (c.y - a.y) * (d.x - a.x);
  return edges.some(([e0, e1]) => o(p, q, e0) * o(p, q, e1) < 0 && o(e0, e1, p) * o(e0, e1, q) < 0);
}

/** 화면에 투영한 폴리라인들이 상자에 맞는가 (윈도우: 모든 점이 안, 크로싱: 어느 선분이든 걸침) */
export function boxMatches(b: BoxResult, polylines: readonly (readonly ScreenPoint[])[]): boolean {
  if (!b.crossing) return polylines.every((pl) => pl.every((p) => inside(b, p)));
  return polylines.some((pl) => pl.some((p, i) => (i === 0 ? inside(b, p) : segHitsBox(b, pl[i - 1]!, p))));
}
