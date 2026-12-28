// 치수 긋기: 잴 자리를 차례로 클릭하고, 빈 곳을 클릭하면 그 자리에 치수선이 놓인다 (레빗과 같은 순서).
import { t, shown } from '../../i18n';
import { dimensionCandidates, measureDir, refKey, resolveRef, type DimensionCandidate, type DimensionMark, type DrawingView } from '../../model/dimension';
import type { GlobalId } from '../../model/globalId';
import type { ParameterRegistry } from '../../model/parameters';
import type { ModelQuery } from '../../model/query';
import type { DimensionRef, DimensionType, Point2 } from '../../model/types';
import type { LabelSpec } from '../overlays';
import type { Viewport } from '../viewport';
import type { DimLayer } from './dimLayer';

/** 벽에서 먼저 찾을 자리 */
export const DIM_PICKS = ['all', 'core', 'finish', 'center'] as const;
export type DimPick = (typeof DIM_PICKS)[number];
export interface DimSettings {
  typeId: GlobalId | null;
  pick: DimPick;
}
export const currentDimType = (s: DimSettings, q: ModelQuery): DimensionType => q.dimensionTypes().find((x) => x.id === s.typeId) ?? q.dimensionTypes()[0]!;

export interface DimToolHost {
  readonly vp: Viewport;
  readonly layer: DimLayer;
  readonly registry: ParameterRegistry;
  readonly settings: DimSettings;
  query(): ModelQuery;
  view(): DrawingView;
  shown(id: GlobalId): boolean;
  /** 마우스 아래의 요소 */
  pick(ev: { clientX: number; clientY: number }): GlobalId | null;
  /** 선이 없는 요소에서 잴 끝점 (뷰의 2D 좌표) */
  points(): readonly Point2[];
  labels(specs: readonly LabelSpec[]): void;
  place(args: { viewId: GlobalId; refs: readonly DimensionRef[]; through: Point2; dir: Point2; typeId: GlobalId }): boolean;
  done(): void;
  changed(): void;
}

const NEAR_PX = 9;
const IN_PICK: Record<DimPick, readonly string[]> = { all: [], core: ['coreExterior', 'coreInterior'], finish: ['finishExterior', 'finishInterior'], center: ['coreCenter', 'wallCenter'] };

export function refLabel(r: DimensionRef, q: ModelQuery): string {
  if (r.kind === 'wall') return t(`wall.location.${r.at}`);
  if (r.kind === 'level') return shown(q.get(r.id, 'level')?.name ?? '');
  if (r.kind === 'refPlane') return shown(q.get(r.id, 'refPlane')?.name ?? '');
  if (r.kind === 'edge') return t('dim.ref.edge');
  if (r.kind === 'point') return t('dim.ref.point');
  if (r.kind === 'wallEnd') return t('dim.ref.wallEnd');
  if (r.kind === 'wallZ') return t(r.at === 'top' ? 'dim.ref.wallTop' : 'dim.ref.wallBottom');
  if (r.kind === 'plate') return t(`dim.ref.plate.${r.at}`);
  return t(`dim.ref.opening.${r.at}`);
}

export class DimensionTool {
  readonly op = 'dimension' as const;
  readonly label = t('op.dimension');
  private last: PointerEvent | null = null;
  private picked: { readonly ref: DimensionRef; readonly mark: DimensionMark }[] = [];
  private hits: DimensionCandidate[] = [];
  private turn = 0;
  private cache: { key: readonly unknown[]; list: DimensionCandidate[] } | null = null;

  constructor(private readonly host: DimToolHost) {}

  hint(): string {
    return t(this.picked.length > 1 ? 'hint.dimension.place' : this.picked.length ? 'hint.dimension.more' : 'hint.dimension.first');
  }
  dispose(): void {
    this.host.layer.draft = null;
    this.host.labels([]);
    this.host.vp.requestRender();
  }

  private candidates(): readonly DimensionCandidate[] {
    const q = this.host.query();
    const v = this.host.view();
    const key = [q.doc, v];
    if (!this.cache || key.some((k, i) => k !== this.cache!.key[i])) {
      this.cache = { key, list: dimensionCandidates(v, q, this.host.registry, (id) => this.host.shown(id)) };
      // 놓는 중에 모델이 바뀌었으면(실행 취소) 자리를 다시 찾는다
      this.picked = this.picked.flatMap((p) => ((mark) => (mark ? [{ ref: p.ref, mark }] : []))(resolveRef(p.ref, v, q, this.host.registry)));
    }
    return this.cache.list;
  }

  /** 마우스 가까이의 자리들 (가까운 것부터) */
  private find(ev: PointerEvent, p: Point2): DimensionCandidate[] {
    const near = NEAR_PX * this.host.vp.worldPerPixel();
    const list = this.candidates();
    const under = new Set([[0, 0], [7, 0], [-7, 0], [0, 7], [0, -7]].map(([x, y]) => this.host.pick({ clientX: ev.clientX + x!, clientY: ev.clientY + y! })));
    const line = this.picked.find((x) => x.mark.dir)?.mark.dir;
    const pick = IN_PICK[this.host.settings.pick];
    const dist = (m: DimensionMark): number => {
      if (!m.dir) return Math.hypot(p[0] - m.p[0], p[1] - m.p[1]);
      const across = Math.abs((p[0] - m.p[0]) * m.dir[1] - (p[1] - m.p[1]) * m.dir[0]);
      const along = (x: Point2) => (x[0] - m.p[0]) * m.dir![0] + (x[1] - m.p[1]) * m.dir![1];
      const [a, b] = [along(m.seg[0]), along(m.seg[1])];
      if (Math.abs(a - b) < 1) return across; // 레벨처럼 끝이 없는 선
      const s = along(p);
      return Math.hypot(across, Math.max(0, Math.min(a, b) - s, s - Math.max(a, b)));
    };
    const ok = list
      .filter((c) => (c.near || (c.ref.kind !== 'point' && under.has(c.ref.id))) && !(c.ref.kind === 'wall' && pick.length && !pick.includes(c.ref.at)) && (!line || !c.mark.dir || Math.abs(line[0] * c.mark.dir[1] - line[1] * c.mark.dir[0]) < 1e-3))
      .map((c) => ({ c, d: dist(c.mark) }))
      .filter((x) => x.d <= near)
      .sort((a, b) => a.d - b.d)
      .map((x) => x.c);
    if (ok.length) return ok;
    let best: { at: Point2; d: number } | null = null;
    for (const at of this.host.points()) {
      const d = Math.hypot(at[0] - p[0], at[1] - p[1]);
      if (d <= near && d < (best?.d ?? Infinity)) best = { at, d };
    }
    return best ? [{ ref: { kind: 'point', at: best.at }, mark: { p: best.at, dir: null, seg: [best.at, best.at] }, near: true }] : [];
  }

  /** 점만 골랐으면 마우스가 벗어난 쪽으로 가로·세로를 정한다 (레빗의 선형 치수) */
  private hintDir(p: Point2 | null): Point2 {
    if (!p || !this.picked.length) return [1, 0];
    const xs = this.picked.map((x) => x.mark.p[0]);
    const ys = this.picked.map((x) => x.mark.p[1]);
    const off = (v: number, l: number[]) => Math.max(Math.min(...l) - v, v - Math.max(...l), 0);
    const [dx, dy] = [off(p[0], xs), off(p[1], ys)];
    if (dx === dy) return Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? [1, 0] : [0, 1];
    return dy > dx ? [1, 0] : [0, 1];
  }

  pointerMove(ev: PointerEvent): void {
    const moved = !this.last || Math.hypot(ev.clientX - this.last.clientX, ev.clientY - this.last.clientY) > 2;
    this.last = ev;
    if (moved) this.turn = 0;
    this.redraw();
  }

  pointerDown(ev: PointerEvent): void {
    this.pointerMove(ev);
    const p = this.host.layer.at(ev);
    if (!p) return;
    const hit = this.hits[this.turn % Math.max(1, this.hits.length)];
    if (hit) {
      // 이미 고른 자리를 다시 클릭하면 뺀다
      const i = this.picked.findIndex((x) => refKey(x.ref) === refKey(hit.ref));
      if (i >= 0) this.picked.splice(i, 1);
      else this.picked.push({ ref: hit.ref, mark: hit.mark });
    } else if (this.picked.length > 1) {
      const type = currentDimType(this.host.settings, this.host.query());
      if (this.host.place({ viewId: this.host.view().id, refs: this.picked.map((x) => x.ref), through: p, dir: this.hintDir(p), typeId: type.id })) this.picked = [];
    }
    this.redraw();
  }

  cancelStep(): void {
    if (!this.picked.length) return this.host.done();
    this.picked = [];
    this.redraw();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') return this.cancelStep(), true;
    if (e.key === 'Tab') return (this.turn += 1), this.redraw(), true;
    if (e.key === 'Backspace' && this.picked.length) return this.picked.pop(), this.redraw(), true;
    return false;
  }

  redraw(): void {
    const p = this.last && this.host.layer.at(this.last);
    this.hits = this.last && p ? this.find(this.last, p) : [];
    const hover = this.hits[this.turn % Math.max(1, this.hits.length)] ?? null;
    const q = this.host.query();
    const marks = this.picked.map((x) => x.mark);
    const dir = measureDir(marks, this.hintDir(p)) ?? [1, 0];
    this.host.layer.draft = { marks, hover: hover?.mark ?? null, dir, through: p, type: currentDimType(this.host.settings, q) };
    if (hover && this.last) {
      const at = this.host.vp.canvas.getBoundingClientRect();
      const [x, y] = [this.last.clientX - at.left, this.last.clientY - at.top];
      const s = this.host.vp.toScreen(0, 0, 0);
      this.host.labels([{ text: refLabel(hover.ref, q) + (this.hits.length > 1 ? ` · Tab ${(this.turn % this.hits.length) + 1}/${this.hits.length}` : ''), x: 0, y: 0, z: 0, dx: x - s.x, dy: y - s.y - 22, kind: 'ang' }]);
    } else this.host.labels([]);
    this.host.vp.requestRender();
    this.host.changed();
  }
}
