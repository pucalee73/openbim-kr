// 실 도구: 자리를 클릭해 실을 만들고, 나눌 자리의 후보를 클릭해 구분선으로 받아들이고, 구분선을 직접 긋는다.
import { t, tf } from '../../i18n';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import { along, crossOf, dotOf, gap, Rooms, sub, unitOf, type Segment, type Space } from '../../model/room';
import { splitCandidates, type SplitCandidate } from '../../model/roomSplit';
import type { Point2, RoomUse } from '../../model/types';
import type { Viewport } from '../viewport';
import { areaText, legalText, netText } from './roomDraw';
import type { RoomLayer } from './roomLayer';

export interface RoomSettings {
  mode: 'room' | 'line';
  name: string;
  use: RoomUse;
  habitable: boolean;
}

export interface RoomToolHost {
  readonly vp: Viewport;
  readonly layer: RoomLayer;
  readonly registry: ParameterRegistry;
  readonly settings: RoomSettings;
  query(): ModelQuery;
  levelId(): GlobalId;
  place(at: Point2): void;
  line(lines: readonly { a: Point2; b: Point2 }[]): boolean;
  toast(text: string): void;
  done(): void;
  changed(): void;
}

const NEAR_PX = 10;

/** 선분까지의 거리 */
const reach = (p: Point2, [a, b]: Segment): number => {
  const u = unitOf(a, b);
  const s = Math.min(Math.max(dotOf(sub(p, a), u), 0), gap(a, b));
  return gap(p, along(a, u, s));
};

/** 가까이의 벽 모서리 → 벽 면. 앞 점이 있으면 가로·세로와 벽에 수직인 자리를 먼저 */
export function snapToWalls(p: Point2, from: Point2 | null, rooms: Rooms, levelId: GlobalId, near: number): Point2 {
  const l = rooms.level(levelId);
  const rings = l ? l.solid.flatMap((r) => [r.outer, ...r.holes]) : [];
  const edges = rings.flatMap((r) => r.map((a, i): Segment => [a, r[(i + 1) % r.length]!]));
  const spots: Point2[] = [...rings.flat(), ...(l?.lines ?? []).flatMap((x) => x.seg)];
  // 벽 끝의 가운데
  for (const [a, b] of edges) if (gap(a, b) > 40 && gap(a, b) <= 700) spots.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  const spot = spots.map((x) => ({ x, d: gap(x, p) })).filter((x) => x.d <= near).sort((a, b) => a.d - b.d)[0];
  if (spot) return [...spot.x] as Point2;
  const straight = (q: Point2): Point2 => (!from ? q : Math.abs(q[0] - from[0]) <= near ? [from[0], q[1]] : Math.abs(q[1] - from[1]) <= near ? [q[0], from[1]] : q);
  const edge = edges.map((e) => ({ e, d: reach(p, e) })).filter((x) => x.d <= near).sort((a, b) => a.d - b.d)[0]?.e;
  if (!edge) return straight(p);
  const u = unitOf(...edge);
  const foot = (q: Point2): Point2 => along(edge[0], u, Math.min(Math.max(dotOf(sub(q, edge[0]), u), 0), gap(...edge)));
  if (from) {
    const square = foot(from);
    if (gap(square, p) <= near * 1.5) return square;
    // 가로·세로 선이 면과 만나는 자리
    for (const d of [[1, 0], [0, 1]] as const) {
      const det = crossOf(d, u);
      if (Math.abs(det) < 1e-6) continue;
      const x = along(from, d, crossOf(sub(edge[0], from), u) / det);
      if (gap(x, p) <= near * 1.5) return x;
    }
  }
  return foot(p);
}

export class RoomTool {
  readonly op = 'room' as const;
  readonly label = t('op.room');
  private last: { clientX: number; clientY: number } | null = null;
  private from: Point2 | null = null;
  private cache: { space: Space; list: readonly SplitCandidate[] } | null = null;
  private space: Space | null = null;
  private hot: SplitCandidate | null = null;

  constructor(private readonly host: RoomToolHost) {}

  hint(): string {
    if (this.host.settings.mode === 'line') return t(this.from ? 'hint.room.line2' : 'hint.room.line1');
    return t(this.candidates().length ? 'hint.room.split' : 'hint.room.pick');
  }
  dispose(): void {
    this.host.layer.draft = null;
    this.host.vp.requestRender();
  }
  setMode(mode: RoomSettings['mode']): void {
    this.host.settings.mode = mode;
    this.from = null;
    this.redraw();
  }

  private rooms(): Rooms {
    return Rooms.of(this.host.query(), this.host.registry);
  }
  private near(): number {
    return NEAR_PX * this.host.vp.worldPerPixel();
  }
  candidates(): readonly SplitCandidate[] {
    if (!this.space) return [];
    if (this.cache?.space !== this.space) this.cache = { space: this.space, list: splitCandidates(this.rooms(), this.host.registry, this.space) };
    return this.cache.list;
  }

  pointerMove(ev: PointerEvent): void {
    this.last = ev;
    this.redraw();
  }

  pointerDown(ev: PointerEvent): void {
    this.pointerMove(ev);
    const p = this.host.layer.at(ev);
    if (!p) return;
    if (this.host.settings.mode === 'line') {
      const at = snapToWalls(p, this.from, this.rooms(), this.host.levelId(), this.near());
      if (!this.from) this.from = at;
      else if (gap(this.from, at) >= 10 && this.host.line([{ a: this.from, b: at }])) this.from = null;
    } else if (this.hot) this.accept(this.hot);
    else if (!this.space) this.host.toast(t('msg.room.open'));
    else this.host.place(p);
    this.redraw();
  }

  /** 후보를 구분선으로 */
  accept(c: SplitCandidate): void {
    this.host.line(c.lines.map(([a, b]) => ({ a, b })));
  }

  cancelStep(): void {
    if (this.from) return (this.from = null), this.redraw();
    if (this.host.settings.mode === 'line') return this.setMode('room');
    this.host.done();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') return this.cancelStep(), true;
    const c = this.host.settings.mode === 'room' && /^[1-9]$/.test(e.key) ? this.candidates()[Number(e.key) - 1] : undefined;
    if (c) return this.accept(c), this.redraw(), true;
    return false;
  }

  redraw(): void {
    const p = this.last && this.host.layer.at(this.last);
    const rooms = this.rooms();
    const line = this.host.settings.mode === 'line';
    this.space = p && !line ? rooms.at(this.host.levelId(), p) : null;
    const list = this.candidates();
    this.hot = p ? list.map((c) => ({ c, d: Math.min(...c.lines.map((l) => reach(p, l))) })).filter((x) => x.d <= this.near()).sort((a, b) => a.d - b.d)[0]?.c ?? null : null;
    const at = p && line ? snapToWalls(p, this.from, rooms, this.host.levelId(), this.near()) : null;
    const note = !p || line ? null : this.hot ? `${this.hot.no}. ${this.hot.reasons.map((r) => t(`room.reason.${r}`)).join(' · ')} — ${this.hot.areas.map(areaText).join(' / ')}` : this.space ? `${netText(this.space)} · ${legalText(this.space)}` : null;
    this.host.layer.draft = { space: this.space, candidates: list, hot: this.hot?.no ?? null, line: this.from && at ? [this.from, at] : null, point: at, note: p && note ? { at: p, text: note } : null };
    this.host.vp.requestRender();
    this.host.changed();
  }
}
export const roomCreated = (name: string, s: Space): string => tf('msg.room.created', { name, net: areaText(s.net), legal: areaText(s.legal) });
