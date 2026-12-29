// 고른 바닥의 경사 화살표와 높이 점. 평면도에서는 자리를, 3D·입면·단면에서는 높이를 끈다. 누르면 높이를 숫자로 넣는다. 놓을 때 명령 1회.
import { calc } from './calc';
import { snapToLines, type SnapLine } from '../geometry/lineSnap';
import { refCrossings } from '../geometry/refSnap';
import * as THREE from 'three';
import { t } from '../i18n';
import { cornerPoints, onFloor, SAME } from '../model/floorShape';
import type { GlobalId } from '../model/globalId';
import type { FloorPoint, FloorRecipe, FloorSlope, Point2 } from '../model/types';
import { fmtS, roundTo } from './format';
import type { NumberInput } from './overlays';
import { viewDirection, type Viewport } from './viewport';

export interface FloorGripTarget {
  readonly id: GlobalId;
  readonly recipe: FloorRecipe;
  /** 평평할 때 윗면의 높이 */
  readonly z: number;
  /** 높이 점을 보이나 (경사 화살표가 있으면 화살표) */
  readonly points: boolean;
  /** 도구를 쓰는 중: 보이기만 하고 누를 수는 없다 */
  readonly passive: boolean;
}
export interface FloorGripHost {
  readonly vp: Viewport;
  readonly numInput: NumberInput;
  snapPoints(except: GlobalId): Point2[];
  snapIncrement(): number;
  /** 참조 평면 */
  refLines(): readonly SnapLine[];
  preview(id: GlobalId, recipe: FloorRecipe | null): void;
  commitPoints(id: GlobalId, points: readonly FloorPoint[], folds: readonly (readonly [number, number])[]): void;
  commitSlope(id: GlobalId, slope: FloorSlope): void;
  /** 고른 점이나 접는 선이 바뀜 */
  selected(): void;
  toast(msg: string): void;
}

/** 화면에 보이는 점들: 높이 점, 그리고 아직 높이를 정하지 않은 꼭짓점 */
export function allPoints(r: FloorRecipe): FloorPoint[] {
  const own = r.points ?? [];
  return [...own, ...cornerPoints(r.profile).filter((c) => !own.some((p) => Math.hypot(p.at[0] - c[0], p.at[1] - c[1]) < SAME)).map((at) => ({ at, z: 0 }))];
}
export const signed = (z: number): string => (z > 0 ? `+${fmtS(z)}` : fmtS(z));

type Pick = { readonly kind: 'point'; readonly i: number } | { readonly kind: 'fold'; readonly i: number };
const NS = 'http://www.w3.org/2000/svg';
const SNAP_PX = 10;

export class FloorGrips {
  private readonly layer = document.createElement('div');
  private readonly svg = document.createElementNS(NS, 'svg');
  private target: FloorGripTarget | null = null;
  private pick: Pick | null = null;
  private drag: { i: number; x: number; y: number; recipe: FloorRecipe | null; snaps: Point2[] } | null = null;

  constructor(private readonly host: FloorGripHost) {
    this.layer.className = 'grips floor-grips';
    this.svg.setAttribute('class', 'floor-lines');
    host.vp.overlay.append(this.layer);
    host.vp.onRender(() => this.position());
  }

  get dragging(): boolean {
    return !!this.drag;
  }
  /** 고른 높이 점 (allPoints 번호)이나 접는 선 */
  get picked(): Pick | null {
    return this.pick;
  }

  show(target: FloorGripTarget | null): void {
    if (this.drag) return;
    if (target?.id !== this.target?.id) this.pick = null;
    this.target = target;
    this.layer.replaceChildren();
    if (!target) return;
    this.layer.classList.toggle('passive', target.passive);
    const { slope } = target.recipe;
    this.svg.replaceChildren();
    this.layer.append(this.svg);
    if (slope) {
      this.svg.append(this.path('slope-arrow'));
      [slope.a, slope.b].forEach((_, i) => this.layer.append(this.grip(i, `slope-grip-${i ? 'b' : 'a'}`, t(i ? 'floor.slope.end' : 'floor.slope.start')), this.label(i)));
    } else if (target.points) {
      const pts = allPoints(target.recipe);
      if (this.pick?.kind === 'point' && this.pick.i >= pts.length) this.pick = null;
      const folds = target.recipe.folds ?? [];
      folds.forEach((_, i) => this.svg.append(this.path(this.pick?.kind === 'fold' && this.pick.i === i ? 'fold-line on' : 'fold-line')));
      // 점선의 빈틈을 눌러도 골라지게, 누르는 것은 안 보이는 실선이 받는다
      folds.forEach((_, i) => {
        const el = this.path('fold-hit');
        el.dataset.testid = `fold-${i}`;
        el.addEventListener('pointerdown', (e) => (e.stopPropagation(), e.preventDefault(), this.select({ kind: 'fold', i })));
        this.svg.append(el);
      });
      pts.forEach((_, i) => this.layer.append(this.grip(i, `floor-point-${i}`, t('floor.point.title')), this.label(i)));
    }
    this.position();
  }

  private path(cls: string): SVGPathElement {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('class', cls);
    return p;
  }

  private grip(i: number, id: string, title: string): HTMLElement {
    const el = document.createElement('div');
    el.className = this.pick?.kind === 'point' && this.pick.i === i ? 'wall-grip on' : 'wall-grip';
    el.dataset.i = String(i);
    el.dataset.testid = id;
    el.title = title;
    el.addEventListener('pointerdown', (e) => this.start(e, i));
    el.addEventListener('wheel', (e) => this.host.vp.forwardWheel(e), { passive: false });
    return el;
  }
  private label(i: number): HTMLElement {
    const el = document.createElement('div');
    el.className = 'floor-z';
    el.dataset.i = String(i);
    el.dataset.testid = `floor-z-${i}`;
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.askHeight(i);
    });
    return el;
  }

  private select(p: Pick | null): void {
    this.pick = p;
    this.show(this.target);
    this.host.selected();
  }
  clearPick(): boolean {
    if (!this.pick) return false;
    this.select(null);
    return true;
  }

  /** 지금 보이는 점들의 자리와 높이 */
  private spots(): readonly FloorPoint[] {
    const tg = this.target;
    if (!tg) return [];
    const r = this.drag?.recipe ?? tg.recipe;
    return r.slope ? [{ at: r.slope.a, z: r.slope.za }, { at: r.slope.b, z: r.slope.zb }] : allPoints(r);
  }

  private position(): void {
    const tg = this.target;
    if (!tg) return;
    const at = this.spots().map((p) => this.host.vp.toScreen(p.at[0], p.at[1], tg.z + p.z));
    const list = this.spots();
    for (const el of this.layer.querySelectorAll<HTMLElement>('[data-i]')) {
      const i = Number(el.dataset.i);
      const s = at[i];
      if (!s) continue;
      el.style.left = `${s.x}px`;
      el.style.top = `${s.y}px`;
      if (el.classList.contains('floor-z')) el.textContent = signed(list[i]!.z);
    }
    const lines = [...this.svg.children] as SVGPathElement[];
    if (tg.recipe.slope && at.length === 2) {
      const [p, q] = at as [{ x: number; y: number }, { x: number; y: number }];
      const L = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const [ux, uy] = [(q.x - p.x) / L, (q.y - p.y) / L];
      const head = [1, -1].map((k) => `M${q.x - ux * 9} ${q.y - uy * 9}L${q.x - ux * 24 - uy * 8 * k} ${q.y - uy * 24 + ux * 8 * k}`).join('');
      lines[0]?.setAttribute('d', `M${p.x} ${p.y}L${q.x} ${q.y}${head}`);
    } else {
      const folds = tg.recipe.folds ?? [];
      folds.forEach(([a, b], i) => {
        if (at[a] && at[b]) for (const l of [lines[i], lines[folds.length + i]]) l?.setAttribute('d', `M${at[a]!.x} ${at[a]!.y}L${at[b]!.x} ${at[b]!.y}`);
      });
    }
  }

  /** 옆이나 비스듬히 보는 중이면 화면에서 1 mm 위로 = 몇 px */
  private upOnScreen(p: Point2, z: number): readonly [number, number] | null {
    const { theta, phi } = this.host.vp.view;
    if (Math.abs(viewDirection(theta, phi).z) > 0.999) return null;
    const [a, b] = [this.host.vp.toScreen(p[0], p[1], z), this.host.vp.toScreen(p[0], p[1], z + 1000)];
    return [(b.x - a.x) / 1000, (b.y - a.y) / 1000];
  }

  private start(ev: PointerEvent, i: number): void {
    if (ev.button !== 0 || !this.target) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.host.numInput.close();
    this.drag = { i, x: ev.clientX, y: ev.clientY, recipe: null, snaps: this.host.snapPoints(this.target.id) };
    window.addEventListener('pointermove', this.move);
    window.addEventListener('pointerup', this.up);
  }

  private readonly move = (ev: PointerEvent) => {
    const [d, tg] = [this.drag, this.target];
    if (!d || !tg || (!d.recipe && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 3)) return;
    const { slope } = tg.recipe;
    const now = slope ? [{ at: slope.a, z: slope.za }, { at: slope.b, z: slope.zb }][d.i]! : allPoints(tg.recipe)[d.i]!;
    const up = this.upOnScreen(now.at, tg.z + now.z);
    let next: FloorPoint;
    if (up) {
      // 화면의 위아래 = 높이
      const k = ((ev.clientX - d.x) * up[0] + (ev.clientY - d.y) * up[1]) / (up[0] ** 2 + up[1] ** 2);
      next = { at: now.at, z: roundTo(now.z + k, this.host.snapIncrement()) };
    } else {
      if (!slope && this.fixed(tg.recipe, now.at)) return; // 꼭짓점의 자리는 경계 편집으로
      const p = this.pointAt(ev, tg.z + now.z);
      if (!p || (!slope && !onFloor(p, tg.recipe.profile))) return;
      next = { at: p, z: now.z };
    }
    document.body.classList.add('dragging');
    d.recipe = this.changed(d.i, next);
    if (d.recipe) this.host.preview(tg.id, d.recipe);
    this.position();
  };

  private fixed(r: FloorRecipe, p: Point2): boolean {
    return cornerPoints(r.profile).some((c) => Math.hypot(c[0] - p[0], c[1] - p[1]) < SAME);
  }

  private changed(i: number, next: FloorPoint): FloorRecipe | null {
    const r = this.target!.recipe;
    if (r.slope) {
      const s: FloorSlope = i ? { ...r.slope, b: next.at, zb: next.z } : { ...r.slope, a: next.at, za: next.z };
      return Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) < 1 ? null : { ...r, slope: s };
    }
    const own = r.points?.length ?? 0;
    const pts = allPoints(r);
    // 높이를 처음 정하는 꼭짓점은 높이 점 목록 끝에 더한다 (접는 선의 번호가 밀리지 않게)
    const points = i < own ? pts.slice(0, own).map((p, k) => (k === i ? next : p)) : [...pts.slice(0, own), next];
    return { ...r, points };
  }

  private pointAt(ev: PointerEvent, z: number): Point2 | null {
    const { vp } = this.host;
    const hit = vp.ray(ev).intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());
    if (!hit) return null;
    const m = vp.local(ev);
    let best: Point2 | null = null;
    let bd = SNAP_PX;
    const lines = this.host.refLines();
    for (const p of [...this.drag!.snaps, ...refCrossings(lines)]) {
      const s = vp.toScreen(p[0], p[1], z);
      const d = Math.hypot(s.x - m.x, s.y - m.y);
      if (d < bd) [best, bd] = [p, d];
    }
    const inc = this.host.snapIncrement();
    if (best) return best;
    const ref = snapToLines({ lines, mouse: m, at: [hit.x, hit.y], toScreen: (q) => vp.toScreen(q[0], q[1], z), increment: inc });
    return ref ? [roundTo(ref.p[0], 0), roundTo(ref.p[1], 0)] : [roundTo(hit.x, inc), roundTo(hit.y, inc)];
  }

  private readonly up = () => {
    const [d, tg] = [this.drag, this.target];
    this.stop();
    if (!d || !tg) return;
    if (d.recipe) {
      this.host.preview(tg.id, null);
      return this.commit(d.recipe);
    }
    // 끌지 않고 눌렀으면: 고르고 높이를 묻는다
    if (!tg.recipe.slope) this.select({ kind: 'point', i: d.i });
    setTimeout(() => this.askHeight(d.i)); // 누르기의 기본 동작이 지나간 뒤에
  };

  private commit(r: FloorRecipe): void {
    if (r.slope) this.host.commitSlope(this.target!.id, r.slope);
    else this.host.commitPoints(this.target!.id, r.points ?? [], r.folds ?? []);
  }

  /** 점의 높이를 숫자로 */
  askHeight(i: number): void {
    const tg = this.target;
    const p = this.spots()[i];
    if (!tg || !p) return;
    const s = this.host.vp.toScreen(p.at[0], p.at[1], tg.z + p.z);
    this.host.numInput.edit({ x: s.x, y: s.y + 26 }, { width: this.host.vp.width, height: this.host.vp.height }, fmtS(p.z), t('floor.point.input'), (str) => this.setHeight(i, calc(str)));
  }
  setHeight(i: number, z: number): void {
    const p = this.spots()[i];
    if (!p) return;
    if (!Number.isFinite(z)) return this.host.toast(t('msg.needNumber'));
    const r = this.changed(i, { at: p.at, z: roundTo(z, 0) });
    if (r) this.commit(r);
  }

  /** 고른 점(꼭짓점이면 높이 0으로)이나 접는 선 지우기 */
  removePicked(): boolean {
    const [p, tg] = [this.pick, this.target];
    if (!p || !tg) return false;
    const { points = [], folds = [] } = tg.recipe;
    this.pick = null;
    if (p.kind === 'fold') this.host.commitPoints(tg.id, points, folds.filter((_, i) => i !== p.i));
    else if (p.i < points.length) {
      const shift = (k: number) => (k > p.i ? k - 1 : k);
      this.host.commitPoints(tg.id, points.filter((_, i) => i !== p.i), folds.filter((f) => !f.includes(p.i)).map(([a, b]) => [shift(a), shift(b)] as const));
    } else this.show(tg);
    return true;
  }

  /** Esc */
  cancel(): boolean {
    if (!this.drag) return false;
    this.stop();
    if (this.target) this.host.preview(this.target.id, null);
    return true;
  }
  private stop(): void {
    this.drag = null;
    window.removeEventListener('pointermove', this.move);
    window.removeEventListener('pointerup', this.up);
    document.body.classList.remove('dragging');
    this.position();
  }
}

/** "1/100", "1:100", "2%", "1.5°", "2"(= %) → 내려가는 기울기. 못 읽으면 null */
export function parseSlope(s: string): number | null {
  const x = s.replace(/\s|,/g, '');
  const m = /^(-?\d+(?:\.\d+)?)[/:](\d+(?:\.\d+)?)$/.exec(x);
  if (m) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : null;
  const n = /^(-?\d+(?:\.\d+)?)(%|°|도)?$/.exec(x);
  if (!n) return null;
  const v = Number(n[1]);
  if (n[2] === '°' || n[2] === '도') return Math.abs(v) < 80 ? Math.tan((v * Math.PI) / 180) : null;
  return v / 100;
}
export const slopeRatio = (s: FloorSlope): number => (s.za - s.zb) / Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
export const slopeText = (k: number): string => (Math.abs(k) < 1e-9 ? '0' : `${k < 0 ? '-' : ''}1/${Math.round((1 / Math.abs(k)) * 100) / 100}`);
export const slopeInfo = (k: number): string => `${Math.round(k * 1e4) / 100}% · ${Math.round(((Math.atan(k) * 180) / Math.PI) * 100) / 100}°`;
