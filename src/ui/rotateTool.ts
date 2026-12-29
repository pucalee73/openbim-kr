// 회전(RO) — 3D 요소·인플레이스 형상·스케치 곡선에 같이 쓴다. 중심점 → 시작선 → 끝선 (결정사항 2026-12-29 (12)).
// 중심점 단계에서 Enter는 선택한 것의 가운데. 다시 정하려면 스페이스바나 중심점 클릭. 숫자를 넣으면 그 각도로 바로 돌린다(반시계가 +).
// 요소는 레벨 평면에서(수직축 둘레로) 돌린다.
import * as THREE from 'three';
import { t, tf } from '../i18n';
import type { PlaneTransform } from '../model/profile';
import type { Point2 } from '../model/types';
import { fmtS, roundTo } from './format';
import { STARTS_NUMBER } from './calc';
import { parseNumbers, type LabelSpec } from './overlays';
import { TransformTool, type TransformHost, type TransformOptions } from './transformTool';

const DEG = Math.PI / 180;
/** 처음 방향에서 이 간격마다 붙는다 (Ortho를 켰을 때) */
const STEP = 15;
const STEP_TOL = 2;

export class RotateTool extends TransformTool {
  /** 고른 것의 가운데: 중심점을 찍을 때 스냅되고, Enter로 고른다 */
  private readonly mid: Point2 = [0, 0];
  private center: Point2 = [0, 0];
  private step: 'start' | 'end' | 'center' = 'center';
  private start: Point2 | null = null;
  /** 지금 각도 (도, 반시계 +) */
  private angle: number | null = null;
  private at: { p: Point2; snap: boolean } | null = null;
  private ready = false;

  constructor(host: TransformHost, options: TransformOptions, center: Point2) {
    super(host, 'rotate', options);
    this.mid = this.center = [roundTo(center[0], 0), roundTo(center[1], 0)];
    this.ready = true;
    this.redraw();
  }

  override hint(): string {
    return t(this.step === 'center' ? 'hint.op.rotateCenter' : this.step === 'end' ? 'hint.op.rotateEnd' : 'hint.op.rotateStart');
  }

  /** 화면 위 가운데의 안내 */
  guide(): string {
    return t(this.step === 'center' ? 'guide.rotate.center' : this.step === 'end' ? 'guide.rotate.end' : 'guide.rotate.start');
  }

  protected override pointAt(ev: PointerEvent): ReturnType<TransformTool['pointAt']> {
    const pt = super.pointAt(ev);
    if (!pt || pt.snap || this.step !== 'center') return pt;
    const z = this.host.planeZ();
    const [m, q] = [this.host.vp.local(ev), this.host.vp.toScreen(this.mid[0], this.mid[1], z)];
    return Math.hypot(q.x - m.x, q.y - m.y) < 11 ? { p: this.mid, snap: true, w: z } : pt;
  }

  protected override currentTransform(): PlaneTransform | null {
    return this.angle ? { kind: 'rotate', c: this.center, angle: this.angle } : null;
  }

  private track(ev: PointerEvent): boolean {
    this.lastMouse = this.host.vp.local(ev);
    const pt = this.pointAt(ev);
    if (!pt) {
      this.at = null;
      return false;
    }
    this.at = { p: pt.p, snap: pt.snap };
    if (this.step !== 'end') return true;
    const raw = this.host.vp.planePoint(ev, this.host.planeZ())!;
    const q: Point2 = pt.snap ? pt.p : [raw.x, raw.y];
    const [c, s] = [this.center, this.start!];
    if (Math.hypot(q[0] - c[0], q[1] - c[1]) < 0.01) return true;
    let deg = (Math.atan2(q[1] - c[1], q[0] - c[0]) - Math.atan2(s[1] - c[1], s[0] - c[0])) / DEG;
    deg = ((((deg + 180) % 360) + 360) % 360) - 180;
    if (!pt.snap) {
      const near = Math.round(deg / STEP) * STEP;
      deg = this.host.ortho() !== ev.shiftKey && Math.abs(deg - near) < STEP_TOL ? near : Math.round(deg);
      this.at = { p: q, snap: false };
    }
    this.angle = deg === -180 ? 180 : deg;
    return true;
  }

  override pointerMove(ev: PointerEvent): void {
    this.track(ev);
    this.host.preview(this.currentTransform(), this.copies());
    this.redraw();
  }

  override pointerDown(ev: PointerEvent): void {
    this.host.numInput.close();
    // 평면을 옆에서 보면 점을 찍을 수 없다 (숫자 입력은 된다)
    if (!this.track(ev)) return this.host.toast(t(this.step === 'center' ? 'op.msg.rotateCenterView' : 'op.msg.rotateView'));
    const p = this.at!.p;
    if (this.step === 'center') return this.setCenter(p);
    if (this.step === 'start') {
      const q = this.host.vp.toScreen(this.center[0], this.center[1], this.host.planeZ());
      if (Math.hypot(q.x - this.lastMouse.x, q.y - this.lastMouse.y) < 10) return this.moveCenter();
      this.start = p;
      this.angle = null;
      this.step = 'end';
      this.redraw();
      return this.host.changed();
    }
    if (!this.angle) return this.host.toast(t('op.msg.rotateZero'));
    this.finish();
  }

  private moveCenter(): void {
    this.step = 'center';
    this.start = this.angle = null;
    this.host.preview(null, 0);
    this.redraw();
    this.host.changed();
  }

  private setCenter(p: Point2): void {
    this.center = p;
    this.at = null;
    this.step = 'start';
    this.redraw();
    this.host.changed();
  }

  override cancelStep(): void {
    // 끝선 → 시작선 → 중심점 → 끝내기
    if (this.step === 'center') return this.host.done();
    this.step = this.step === 'end' ? 'start' : 'center';
    this.start = this.angle = null;
    this.host.preview(null, 0);
    this.redraw();
    this.host.changed();
  }

  override keyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    if (e.key === ' ') {
      this.moveCenter();
      return true;
    }
    if (e.key === 'Enter' && this.step === 'center') {
      this.setCenter(this.mid);
      return true;
    }
    if (STARTS_NUMBER.test(e.key) && e.key !== '@') {
      this.host.numInput.open(this.lastMouse, { width: this.host.vp.width, height: this.host.vp.height }, e.key, t(this.step === 'center' ? 'op.input.rotateCenter' : 'op.input.angle'), (v) => this.applyNumeric(v));
      return true;
    }
    return e.key === 'Escape' ? super.keyDown(e) : false;
  }

  override applyNumeric(str: string): void {
    if (!str.trim()) return;
    const v = parseNumbers(str)?.values;
    if (!v) return this.host.toast(t('sketch.msg.badNumber'));
    if (this.step === 'center') {
      if (v.length !== 2) return this.host.toast(t('op.msg.rotateCenterFirst'));
      return this.setCenter([roundTo(v[0]!, 0), roundTo(v[1]!, 0)]);
    }
    if (v.length !== 1) return this.host.toast(t('sketch.msg.tooManyValues'));
    // 시작선을 찍고 돌리던 중이면 그 방향으로
    const deg = v[0]! * (this.step === 'end' && (this.angle ?? 0) < 0 ? -1 : 1);
    if (Math.abs(deg % 360) < 1e-6) return this.host.toast(t('op.msg.rotateZero'));
    this.angle = deg;
    this.finish();
  }

  override redraw(): void {
    if (!this.ready) return;
    this.clearGroup();
    const z = this.host.planeZ();
    const wpp = this.host.vp.worldPerPixel();
    const c = this.step === 'center' && this.at ? this.at.p : this.center;
    const labels: LabelSpec[] = [];
    // 중심 표시: 십자와 동그라미
    const r = 9 * wpp;
    const ring = (rad: number, a0: number, a1: number): Point2[] =>
      Array.from({ length: 33 }, (_, i) => a0 + ((a1 - a0) * i) / 32).map((a): Point2 => [c[0] + rad * Math.cos(a), c[1] + rad * Math.sin(a)]);
    this.line(ring(r, 0, 2 * Math.PI), z);
    this.line([[c[0] - r * 1.6, c[1]], [c[0] + r * 1.6, c[1]]], z);
    this.line([[c[0], c[1] - r * 1.6], [c[0], c[1] + r * 1.6]], z);
    if (this.step === 'center' && this.at) {
      // 고른 것의 가운데 자리 (다른 곳을 가리키는 동안)
      const [x, y] = this.mid;
      this.line([[x - r, y - r], [x + r, y + r]], z, false, 0.45);
      this.line([[x - r, y + r], [x + r, y - r]], z, false, 0.45);
    }
    if (this.step === 'start' && this.at) this.line([c, this.at.p], z, true, 0.6);
    if (this.step === 'end' && this.start) {
      const s = this.start;
      const R = Math.hypot(s[0] - c[0], s[1] - c[1]);
      const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]);
      this.line([c, s], z, true, 0.6);
      if (this.angle) {
        const a1 = a0 + this.angle * DEG;
        const far = Math.max(R, this.at ? Math.hypot(this.at.p[0] - c[0], this.at.p[1] - c[1]) : 0);
        this.line([c, [c[0] + far * Math.cos(a1), c[1] + far * Math.sin(a1)]], z, true);
        const rad = Math.min(R, 70 * wpp);
        this.line(ring(rad, a0, a1), z);
        const m = (a0 + a1) / 2;
        labels.push({ text: tf('op.label.angle', { a: fmtS(this.angle) }), x: c[0] + (rad + 24 * wpp) * Math.cos(m), y: c[1] + (rad + 24 * wpp) * Math.sin(m), z, kind: 'grip' });
      }
    }
    this.host.overlays.set(labels, this.at?.snap ? [this.at.p[0], this.at.p[1], z] : null);
    this.host.vp.requestRender();
  }
}

/** 점들을 감싸는 상자의 가운데 (회전 중심의 처음 자리) */
export function middle(pts: Iterable<readonly number[]>): Point2 {
  const b = new THREE.Box2();
  for (const p of pts) b.expandByPoint(new THREE.Vector2(p[0], p[1]));
  if (b.isEmpty()) return [0, 0];
  return [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2];
}
