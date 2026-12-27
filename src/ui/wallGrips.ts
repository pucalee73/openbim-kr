// 고른 벽의 양 끝 그립: 끌어서 길이와 방향을 바꾼다. 놓을 때 wall.edit 1회.
import { snapToLines, type SnapLine } from '../geometry/lineSnap';
import { refCrossings } from '../geometry/refSnap';
import * as THREE from 'three';
import { t } from '../i18n';
import type { GlobalId } from '../model/globalId';
import { bulgeThrough } from '../model/profile';
import type { Point2, WallLine } from '../model/types';
import { lineLength, lineOf } from '../model/wall';
import { fmtS, roundTo } from './format';
import type { LabelSpec } from './overlays';
import { viewDirection, type Viewport } from './viewport';

export interface WallGripTarget {
  readonly id: GlobalId;
  readonly line: WallLine;
  /** 벽 아래면의 높이 */
  readonly z: number;
  /** 접합을 끈 끝 */
  readonly off: { readonly a: boolean; readonly b: boolean };
}

export interface WallGripHost {
  readonly vp: Viewport;
  snapPoints(except: GlobalId): Point2[];
  ortho(): boolean;
  snapIncrement(): number;
  /** 참조 평면 */
  refLines(): readonly SnapLine[];
  preview(id: GlobalId, line: WallLine | null): void;
  commit(id: GlobalId, line: WallLine): void;
  labels(specs: LabelSpec[]): void;
  /** 우클릭: 그 끝의 접합 켜기·끄기 */
  toggleJoin(id: GlobalId, end: 'a' | 'b'): void;
}

const SNAP_PX = 10;

export class WallGrips {
  private readonly layer = document.createElement('div');
  private target: WallGripTarget | null = null;
  private drag: { end: 'a' | 'b'; x: number; y: number; line: WallLine | null; snaps: Point2[] } | null = null;

  constructor(private readonly host: WallGripHost) {
    this.layer.className = 'grips';
    host.vp.overlay.append(this.layer);
    host.vp.onRender(() => this.position());
  }

  get dragging(): boolean {
    return !!this.drag;
  }

  show(target: WallGripTarget | null): void {
    if (this.drag) return;
    this.target = target;
    this.layer.replaceChildren();
    if (!target) return;
    for (const end of ['a', 'b'] as const) {
      const el = document.createElement('div');
      el.className = target.off[end] ? 'wall-grip off' : 'wall-grip';
      el.dataset.end = end;
      el.dataset.testid = `wall-grip-${end}`;
      el.title = `${t(end === 'a' ? 'wall.grip.start' : 'wall.grip.end')} · ${t('wall.grip')}`;
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.host.toggleJoin(target.id, end);
      });
      el.addEventListener('pointerdown', (e) => this.start(e, end));
      el.addEventListener('wheel', (e) => this.host.vp.forwardWheel(e), { passive: false });
      this.layer.append(el);
    }
    this.position();
  }

  private position(): void {
    const tg = this.target;
    if (!tg) return;
    const line = this.drag?.line ?? tg.line;
    const { theta, phi } = this.host.vp.view;
    const side = Math.abs(viewDirection(theta, phi).z) < 0.1; // 옆에서 보면 평면 위로 끌 수 없다
    for (const el of this.layer.children as HTMLCollectionOf<HTMLElement>) {
      const p = line[el.dataset.end as 'a' | 'b'];
      const s = this.host.vp.toScreen(p[0], p[1], tg.z);
      el.style.display = side ? 'none' : 'block';
      el.style.left = `${s.x}px`;
      el.style.top = `${s.y}px`;
    }
  }

  private start(ev: PointerEvent, end: 'a' | 'b'): void {
    if (ev.button !== 0 || !this.target) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.drag = { end, x: ev.clientX, y: ev.clientY, line: null, snaps: this.host.snapPoints(this.target.id) };
    window.addEventListener('pointermove', this.move);
    window.addEventListener('pointerup', this.up);
  }

  private readonly move = (ev: PointerEvent) => {
    const [d, tg] = [this.drag, this.target];
    if (!d || !tg || (!d.line && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 3)) return;
    document.body.classList.add('dragging');
    const p = this.point(ev);
    if (!p) return;
    const g = tg.line.mid ? bulgeThrough(tg.line.a, tg.line.b, tg.line.mid) : 0;
    const [a, b] = d.end === 'a' ? [p, tg.line.b] : [tg.line.a, p];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1) return;
    d.line = g ? lineOf([[a[0], a[1], g], b]) : { a, b };
    this.host.preview(tg.id, d.line);
    this.host.labels([{ text: fmtS(lineLength(d.line)), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, z: tg.z, kind: 'grip' }]);
  };

  /** 놓을 점: 꼭짓점 → 원래 방향 → 직교 → 증분 */
  private point(ev: PointerEvent): Point2 | null {
    const { vp } = this.host;
    const tg = this.target!;
    const d = this.drag!;
    const hit = vp.ray(ev).intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -tg.z), new THREE.Vector3());
    if (!hit) return null;
    const m = vp.local(ev);
    let best: Point2 | null = null;
    let bd = SNAP_PX;
    const lines = this.host.refLines();
    const toRef = (ortho: number | null) => snapToLines({ lines, mouse: m, at: [hit.x, hit.y], toScreen: (q) => vp.toScreen(q[0], q[1], tg.z), anchor: d.end === 'a' ? tg.line.b : tg.line.a, ortho, increment: this.host.snapIncrement() });
    for (const p of [...d.snaps, ...refCrossings(lines)]) {
      const s = vp.toScreen(p[0], p[1], tg.z);
      const dist = Math.hypot(s.x - m.x, s.y - m.y);
      if (dist < bd) [best, bd] = [p, dist];
    }
    if (best) return best;
    const fixed = d.end === 'a' ? tg.line.b : tg.line.a;
    const from = tg.line[d.end];
    const v = [hit.x - fixed[0], hit.y - fixed[1]] as const;
    const dirs = [Math.atan2(from[1] - fixed[1], from[0] - fixed[0]), ...(this.host.ortho() ? [0, 1, 2, 3].map((k) => (k * Math.PI) / 2) : [])];
    const inc = this.host.snapIncrement();
    for (const ang of dirs) {
      const u = [Math.cos(ang), Math.sin(ang)] as const;
      const along = v[0] * u[0] + v[1] * u[1];
      const off = Math.abs(v[0] * u[1] - v[1] * u[0]) / vp.worldPerPixel();
      if (along <= 0 || off > 8) continue;
      const ref = toRef(ang);
      if (ref) return [roundTo(ref.p[0], 0), roundTo(ref.p[1], 0)];
      const L = roundTo(along, inc);
      return [roundTo(fixed[0] + u[0] * L, 0), roundTo(fixed[1] + u[1] * L, 0)];
    }
    const ref = toRef(null);
    return ref ? [roundTo(ref.p[0], 0), roundTo(ref.p[1], 0)] : [roundTo(hit.x, inc), roundTo(hit.y, inc)];
  }

  private readonly up = () => {
    const [d, tg] = [this.drag, this.target];
    this.stop();
    if (!tg || !d?.line) return;
    this.host.preview(tg.id, null);
    this.host.commit(tg.id, d.line);
  };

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
    this.host.labels([]);
    this.position();
  }
}
