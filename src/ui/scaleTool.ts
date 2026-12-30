// 스케일(RE) — 3D 요소·인플레이스 형상·스케치 곡선·링크에 같이 쓴다. 기준점 → 배율 숫자, 또는 기준 길이의 끝 → 새 길이의 끝 (결정사항 2026-12-30 (6)).
// 기준점은 제자리에 남는다. 가로·세로·높이를 같은 배율로 바꾼다(한 방향만 늘이면 호가 호가 아니게 된다).
import * as THREE from 'three';
import { t, tf } from '../i18n';
import type { PlaneTransform } from '../model/profile';
import type { Point2 } from '../model/types';
import { fmtS, roundTo } from './format';
import { STARTS_NUMBER } from './calc';
import { parseNumbers, type LabelSpec } from './overlays';
import { TransformTool, type TransformHost, type TransformOptions } from './transformTool';

/** 받는 배율 */
export const SCALE_RANGE = [0.001, 1000] as const;

export class ScaleTool extends TransformTool {
  /** 고른 것의 가운데: Enter로 고른다 */
  private readonly mid: Point2 = [0, 0];
  private step: 'base' | 'ref' | 'to' = 'base';
  private base: Point2 = [0, 0];
  /** 기준점이 꼭짓점에 붙었으면 그 높이. 아니면 고른 것의 밑면이 제자리 */
  private baseZ: number | undefined;
  private ref: Point2 | null = null;
  private k: number | null = null;
  private at: Point2 | null = null;
  private ready = false;

  constructor(host: TransformHost, options: TransformOptions, center: Point2) {
    super(host, 'scale', options);
    this.mid = [roundTo(center[0], 0), roundTo(center[1], 0)];
    this.ready = true;
    this.redraw();
  }

  override hint(): string {
    return t(`hint.op.scale.${this.step}`);
  }
  guide(): string {
    return t(`guide.scale.${this.step}`);
  }

  protected override currentTransform(): PlaneTransform | null {
    return this.k && Math.abs(this.k - 1) > 1e-9 ? { kind: 'scale', c: this.base, k: this.k, ...(this.baseZ === undefined ? {} : { z: this.baseZ }) } : null;
  }

  private get refLength(): number {
    return this.ref ? Math.hypot(this.ref[0] - this.base[0], this.ref[1] - this.base[1]) : 0;
  }

  private track(ev: PointerEvent): { p: Point2; snap: boolean; w: number } | null {
    this.lastMouse = this.host.vp.local(ev);
    const pt = this.pointAt(ev);
    this.at = pt?.p ?? null;
    if (pt && this.step === 'to') {
      const L = Math.hypot(pt.p[0] - this.base[0], pt.p[1] - this.base[1]);
      this.k = L > 0.01 ? L / this.refLength : null;
    }
    return pt;
  }

  override pointerMove(ev: PointerEvent): void {
    this.track(ev);
    this.host.preview(this.currentTransform(), 0);
    this.redraw();
  }

  override pointerDown(ev: PointerEvent): void {
    this.host.numInput.close();
    const pt = this.track(ev);
    // 평면을 옆에서 보면 점을 찍을 수 없다 (Enter와 숫자는 된다)
    if (!pt) return this.host.toast(t('op.msg.scaleView'));
    if (this.step === 'base') return this.setBase(pt.p, pt.snap && !this.fromTop(pt.p) ? pt.w : undefined);
    if (this.step === 'ref') {
      if (Math.hypot(pt.p[0] - this.base[0], pt.p[1] - this.base[1]) < 0.01) return this.host.toast(t('op.msg.samePoint'));
      this.ref = pt.p;
      return this.go('to');
    }
    this.apply();
  }

  /** 위에서 내려다보는 뷰인가: 그때는 찍은 점의 높이를 알 수 없다 */
  private fromTop([x, y]: Point2): boolean {
    const [a, b] = [this.host.vp.toScreen(x, y, 0), this.host.vp.toScreen(x, y, 1000)];
    return Math.hypot(a.x - b.x, a.y - b.y) < 0.5;
  }

  private setBase(p: Point2, z?: number): void {
    this.base = p;
    this.baseZ = z;
    this.go('ref');
  }
  private go(step: ScaleTool['step']): void {
    this.step = step;
    this.k = null;
    if (step !== 'to') this.ref = null;
    this.host.preview(null, 0);
    this.redraw();
    this.host.changed();
  }

  private apply(): void {
    if (!this.k || this.k < SCALE_RANGE[0] || this.k > SCALE_RANGE[1]) return this.host.toast(tf('op.msg.scaleRange', { min: SCALE_RANGE[0], max: SCALE_RANGE[1] }));
    if (!this.currentTransform()) return this.host.toast(t('op.msg.scaleOne'));
    this.finish();
  }

  override cancelStep(): void {
    if (this.step === 'base') return this.host.done();
    this.go(this.step === 'to' ? 'ref' : 'base');
  }

  override keyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    if (e.key === 'Enter' && this.step === 'base') {
      this.setBase(this.mid);
      return true;
    }
    if (STARTS_NUMBER.test(e.key) && e.key !== '@' && e.key !== '-') {
      this.host.numInput.open(this.lastMouse, { width: this.host.vp.width, height: this.host.vp.height }, e.key, t(`op.input.scale.${this.step}`), (v) => this.applyNumeric(v));
      return true;
    }
    return e.key === 'Escape' ? super.keyDown(e) : false;
  }

  override applyNumeric(str: string): void {
    if (!str.trim()) return;
    const v = parseNumbers(str)?.values;
    if (!v) return this.host.toast(t('sketch.msg.badNumber'));
    if (this.step === 'base') {
      if (v.length !== 2) return this.host.toast(t('op.msg.scaleBaseFirst'));
      return this.setBase([roundTo(v[0]!, 0), roundTo(v[1]!, 0)]);
    }
    if (v.length !== 1) return this.host.toast(t('sketch.msg.tooManyValues'));
    // 기준 길이를 찍은 뒤의 숫자는 새 길이(mm), 그 전에는 배율
    this.k = this.step === 'to' ? v[0]! / this.refLength : v[0]!;
    this.apply();
  }

  override redraw(): void {
    if (!this.ready) return;
    this.clearGroup();
    const z = this.host.planeZ();
    const wpp = this.host.vp.worldPerPixel();
    const c = this.step === 'base' ? this.at ?? this.mid : this.base;
    const labels: LabelSpec[] = [];
    const r = 7 * wpp;
    this.line([[c[0] - r, c[1] - r], [c[0] + r, c[1] - r], [c[0] + r, c[1] + r], [c[0] - r, c[1] + r], [c[0] - r, c[1] - r]], z);
    if (this.step === 'base' && this.at) {
      const [x, y] = this.mid;
      this.line([[x - r, y - r], [x + r, y + r]], z, false, 0.45);
      this.line([[x - r, y + r], [x + r, y - r]], z, false, 0.45);
    }
    const to = this.at;
    if (this.step === 'ref' && to) {
      this.line([c, to], z, true);
      labels.push({ text: fmtS(Math.hypot(to[0] - c[0], to[1] - c[1])), x: (c[0] + to[0]) / 2, y: (c[1] + to[1]) / 2, z });
    }
    if (this.step === 'to' && this.ref) {
      this.line([c, this.ref], z);
      const dot = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(this.ref[0], this.ref[1], z)]), new THREE.PointsMaterial({ color: 0x1f6fd1, size: 9, sizeAttenuation: false, depthTest: false }));
      dot.renderOrder = 13;
      this.group.add(dot);
      if (to) {
        this.line([c, to], z, true);
        if (this.k) labels.push({ text: tf('op.label.scale', { k: String(Math.round(this.k * 1000) / 1000), d: fmtS(this.k * this.refLength) }), x: to[0], y: to[1], z, kind: 'grip', dy: -18 });
      }
    }
    this.host.overlays.set(labels, null);
    this.host.vp.requestRender();
  }
}
