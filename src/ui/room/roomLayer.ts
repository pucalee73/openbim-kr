// 평면도의 실 이름표와 실 구분선. 클릭해 고르고, 끌어 옮긴다. 도구가 켜져 있을 때의 미리보기(자리, 나눌 자리의 후보)도 여기서 그린다.
import { shown } from '../../i18n';
import type { GlobalId } from '../../model/globalId';
import type { Region } from '../../geometry/clip';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { along, crossOf, gap, Rooms, sub, unitOf, visibleLine, type Segment, type Space } from '../../model/room';
import type { SplitCandidate } from '../../model/roomSplit';
import { viewScale } from '../../model/dimension';
import type { Point2, View } from '../../model/types';
import { BUNDLED_FONT } from '../dim/dimDraw';
import type { Viewport } from '../viewport';
import { legalText, roomLabel, SEPARATOR } from './roomDraw';
import { nameOf, optionOf, type Proposal } from './roomProposals';

export interface RoomLayerHost {
  readonly vp: Viewport;
  readonly registry: ParameterRegistry;
  query(): ModelQuery;
  view(): View | undefined;
  selected(): GlobalId | null;
  interactive(): boolean;
  select(id: GlobalId): void;
  rename(id: GlobalId): void;
  moveLabel(id: GlobalId, at: Point2): void;
  moveLine(id: GlobalId, seg: Segment): void;
  /** 클로드의 제안 (모델에 없는 것) */
  proposals(): readonly Proposal[];
  openProposals(): void;
  /** 가까이의 벽 모서리나 면에 붙인 자리 */
  snap(p: Point2, from: Point2 | null): Point2;
}

/** 도구가 보여 줄 것 */
export interface RoomDraft {
  readonly space: Space | null;
  readonly candidates: readonly SplitCandidate[];
  /** 마우스 아래의 후보 */
  readonly hot: number | null;
  readonly line: Segment | null;
  readonly point: Point2 | null;
  /** 마우스 옆의 글 */
  readonly note: { readonly at: Point2; readonly text: string } | null;
}

const INK = '#20262c';
const BLUE = '#1f6fd1';
const RED = '#c0392b';
const ORANGE = '#c2570c';
const SLATE = '#5b6b7b';
const VIOLET = '#6f42c1';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const f1 = (v: number) => v.toFixed(1);

type Drag = { id: GlobalId; kind: 'label' | 'line' | 0 | 1; x: number; y: number; grab: Point2; at: Point2 | null; seg: Segment | null; moved: boolean };

export class RoomLayer {
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private html = '';
  private drag: Drag | null = null;
  draft: RoomDraft | null = null;
  /** 면적선 도구가 그리는 것 */
  paint: ((to: (p: Point2) => readonly [number, number], font: (size: number, weight: number) => string) => string) | null = null;

  constructor(private readonly host: RoomLayerHost) {
    this.svg.classList.add('dim-layer', 'room-layer');
    this.svg.dataset.testid = 'room-layer';
    host.vp.overlay.prepend(this.svg);
    host.vp.onRender(() => this.render());
    this.svg.addEventListener('pointerdown', (e) => this.down(e));
    this.svg.addEventListener('dblclick', (e) => {
      const el = (e.target as Element).closest<SVGElement>('[data-room]');
      if (el && this.host.interactive()) this.host.rename(el.dataset.room as GlobalId);
    });
    this.svg.addEventListener('wheel', (e) => host.vp.forwardWheel(e), { passive: false });
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', () => this.up());
  }

  get dragging(): boolean {
    return !!this.drag?.moved;
  }
  cancel(): void {
    this.drag = null;
    this.host.vp.requestRender();
  }
  /** 도구가 켜지면 곧바로 클릭을 통과시킨다 */
  sync(): void {
    this.svg.classList.toggle('off', !this.host.interactive());
  }
  at(ev: { clientX: number; clientY: number }): Point2 | null {
    const p = this.host.vp.planePoint(ev, 0);
    return p && [p.x, p.y];
  }
  private rooms(): Rooms {
    return Rooms.of(this.host.query(), this.host.registry);
  }

  private down(e: PointerEvent): void {
    if (e.button === 0 && this.host.interactive() && (e.target as Element).closest('[data-proposal]')) {
      e.stopPropagation();
      return this.host.openProposals();
    }
    const el = (e.target as Element).closest<SVGElement>('[data-room],[data-line]');
    if (e.button !== 0 || !el || !this.host.interactive()) return;
    e.preventDefault();
    e.stopPropagation();
    const id = (el.dataset.room ?? el.dataset.line) as GlobalId;
    const end = (e.target as Element).closest<SVGElement>('[data-end]')?.dataset.end;
    this.host.select(id);
    const grab = this.at(e);
    const q = this.host.query();
    const line = q.get(id, 'roomLine');
    if (grab) this.drag = { id, kind: end ? (Number(end) as 0 | 1) : line ? 'line' : 'label', x: e.clientX, y: e.clientY, grab, at: q.get(id, 'room')?.at ?? null, seg: line ? this.rooms().lineOf(line) : null, moved: false };
  }
  private move(e: PointerEvent): void {
    const g = this.drag;
    if (!g || (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 3)) return;
    const p = this.at(e);
    const q = this.host.query();
    if (!p) return;
    g.moved = true;
    const d = sub(p, g.grab);
    const room = q.get(g.id, 'room');
    const line = q.get(g.id, 'roomLine');
    const was = line && this.rooms().lineOf(line);
    if (room) g.at = [Math.round(room.at[0] + d[0]), Math.round(room.at[1] + d[1])];
    else if (line && was && g.kind === 'line') {
      // 선은 수직으로만 민다: 벽에 닿은 두 끝이 닿은 채로 간다
      const u = unitOf(...was);
      const k = Math.round(crossOf(u, d));
      const n: Point2 = [-u[1], u[0]];
      g.seg = [along(was[0], n, k), along(was[1], n, k)];
    } else if (line && was && typeof g.kind === 'number') {
      const to = this.host.snap(p, was[1 - g.kind]!);
      g.seg = g.kind === 0 ? [to, was[1]] : [was[0], to];
    }
    this.host.vp.requestRender();
  }
  private up(): void {
    const g = this.drag;
    this.drag = null;
    if (!g?.moved) return;
    if (g.kind === 'label') g.at && this.host.moveLabel(g.id, g.at);
    else if (g.seg && gap(...g.seg) > 10) this.host.moveLine(g.id, g.seg);
    this.host.vp.requestRender();
  }

  private render(): void {
    this.sync();
    const v = this.host.view();
    const html = v?.viewType === 'plan' ? this.draw(v) : '';
    if (html === this.html) return;
    this.html = html;
    this.svg.innerHTML = html;
  }

  private draw(v: Extract<View, { viewType: 'plan' }>): string {
    const q = this.host.query();
    const rooms = this.rooms();
    const to = (p: Point2) => ((s) => [s.x, s.y] as const)(this.host.vp.toScreen(p[0], p[1], 0));
    const mm = viewScale(v) / this.host.vp.worldPerPixel();
    const path = (l: Segment) => l.map((p, i) => `${i ? 'L' : 'M'}${to(p).map(f1).join(' ')}`).join('');
    const area = (r: Region) => [r.outer, ...r.holes].map((ring) => `M${ring.map((p) => to(p).map(f1).join(' ')).join('L')}z`).join('');
    const font = (size: number, weight: number) => `style="font:${weight} ${f1(size)}px &quot;${BUNDLED_FONT}&quot;, sans-serif"`;
    const sel = this.host.selected();
    let out = '';

    if (this.paint) out += this.paint(to, font);
    const t = this.draft;
    const picked = sel ? q.get(sel, 'room') : undefined;
    const lit = t?.space ?? (picked && rooms.of(picked));
    if (lit && lit.levelId === v.levelId) out += `<path data-testid="room-area" d="${area(lit.region)}" fill="${BLUE}" fill-opacity="0.1" fill-rule="evenodd" stroke="${BLUE}" stroke-width="1.4"/><path data-testid="room-legal" d="${lit.legalRegion.map(area).join('')}" fill="none" stroke="${BLUE}" stroke-width="1" stroke-dasharray="6 3"/>`;

    for (const l of q.all('roomLine')) {
      if (l.levelId !== v.levelId) continue;
      const seg = this.drag?.id === l.id && this.drag.moved ? this.drag.seg : rooms.lineOf(l);
      if (!seg) continue;
      const on = l.id === sel;
      const d = path(visibleLine(seg, v.levelId, rooms));
      const dash = `${f1(Math.max(4, 2.4 * mm))} ${f1(Math.max(3, 1.2 * mm))}`;
      out += `<g data-line="${l.id}" data-testid="room-line" class="dim${on ? ' on' : ''}"><path d="${d}" fill="none" stroke="${on ? BLUE : INK}" stroke-width="${f1(Math.max(1, SEPARATOR * mm) * (on ? 1.6 : 1))}" stroke-dasharray="${dash}"/><path class="hit" d="${d}"/>`;
      if (on) out += seg.map((p, i) => ((s) => `<circle data-end="${i}" data-testid="room-line-end" class="room-end" cx="${f1(s[0])}" cy="${f1(s[1])}" r="5" fill="#fff" stroke="${BLUE}" stroke-width="1.6"/>`)(to(p))).join('');
      out += '</g>';
    }

    // 제안: 도구를 쓰는 중에는 후보와 섞이지 않게 감춘다
    for (const p of t ? [] : this.host.proposals()) {
      if (p.levelId !== v.levelId) continue;
      const o = optionOf(p);
      out += `<g data-proposal="${p.key}" data-testid="room-proposal" class="dim">${o.rooms.map((r) => `<path d="${area(r.space.region)}" fill="${VIOLET}" fill-opacity="0.07" fill-rule="evenodd" stroke="none"/>`).join('')}${o.lines.map((l) => `<path d="${path(l)}" fill="none" stroke="#fff" stroke-width="5" stroke-opacity="0.75"/><path d="${path(l)}" fill="none" stroke="${VIOLET}" stroke-width="2.2" stroke-dasharray="7 5"/>`).join('')}${o.rooms
        .map((r, i) => {
          const [x, y] = to(r.at);
          const size = Math.max(11, 3 * mm);
          return `<text x="${f1(x)}" y="${f1(y)}" text-anchor="middle" fill="${VIOLET}" class="halo" ${font(size, 700)}>${esc(shown(nameOf(p, i)))}</text><text x="${f1(x)}" y="${f1(y + size * 1.25)}" text-anchor="middle" fill="${VIOLET}" class="halo" ${font(size * 0.75, 400)}>${esc(legalText(r.space))}</text>`;
        })
        .join('')}</g>`;
    }

    for (const c of t?.candidates ?? []) {
      const hot = c.no === t!.hot;
      const color = hot ? BLUE : c.recommended ? ORANGE : SLATE;
      const d = c.lines.map(path).join('');
      const long = c.lines.reduce((a, b) => (gap(...b) > gap(...a) ? b : a));
      const [x, y] = to([(long[0][0] + long[1][0]) / 2, (long[0][1] + long[1][1]) / 2]);
      out += `<g data-testid="room-candidate" data-no="${c.no}"${c.recommended ? ' data-recommended="1"' : ''}><path d="${d}" fill="none" stroke="#fff" stroke-width="5" stroke-opacity="0.75"/><path d="${d}" fill="none" stroke="${color}" stroke-width="${hot ? 3 : c.recommended ? 2.4 : 1.6}" stroke-dasharray="7 5"/><circle cx="${f1(x)}" cy="${f1(y)}" r="10" fill="${color}" stroke="#fff" stroke-width="1.5"/><text x="${f1(x)}" y="${f1(y + 4)}" text-anchor="middle" fill="#fff" ${font(12, 700)}>${c.no}</text></g>`;
    }

    for (const r of q.roomsOn(v.levelId)) {
      const g = this.drag?.id === r.id && this.drag.moved && this.drag.at;
      const [x, y] = to(g || r.at);
      const space = rooms.of(r);
      const on = r.id === sel;
      const color = space ? (on ? BLUE : INK) : RED;
      const lines = roomLabel(r, space).filter((l) => l.size * mm >= 3);
      if (!lines.length) continue;
      out += `<g data-room="${r.id}" data-testid="room-label" class="dim${on ? ' on' : ''}${space ? '' : ' broken'}">${lines.map((l) => `<text x="${f1(x)}" y="${f1(y + l.dy * mm)}" text-anchor="middle" fill="${color}" class="halo" ${font(l.size * mm, l.bold ? 700 : 400)}>${esc(l.text)}</text>`).join('')}</g>`;
    }

    if (t?.line) out += `<path data-testid="room-line-draft" d="${path(t.line)}" fill="none" stroke="${BLUE}" stroke-width="2" stroke-dasharray="7 5"/>`;
    if (t?.point) out += ((s) => `<rect x="${f1(s[0] - 4)}" y="${f1(s[1] - 4)}" width="8" height="8" fill="#fff" stroke="${BLUE}" stroke-width="1.6"/>`)(to(t.point));
    if (t?.note) out += ((s) => `<text data-testid="room-note" x="${f1(s[0] + 16)}" y="${f1(s[1] - 12)}" fill="${BLUE}" class="halo" ${font(13, 700)}>${esc(t.note!.text)}</text>`)(to(t.note.at));
    return out;
  }
}
