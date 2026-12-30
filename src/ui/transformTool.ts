// 이동(MV) · 복사(CO) · 대칭-축 선택(MM) · 대칭-축 그리기(DM) — 3D 요소와 스케치 곡선에 같이 쓰는 도구.
// 레빗처럼 먼저 선택 → 도구 → 기준점 → 목표점 (또는 대칭축). 숫자 입력: 거리(커서 방향) · x,y · @dx,dy.
// 도구는 변환만 정하고, 적용은 호스트가 한다(3D = 명령 1회, 스케치 = 세션 1단계).
import { sectionFrame } from '../geometry/viewPlane';
import { refCrossings } from '../geometry/refSnap';
import { snapToLines, type LineSnap, type SnapLine } from '../geometry/lineSnap';
import * as THREE from 'three';
import { DEFAULT_LENS } from '../geometry/camera';
import { addHighlight } from './highlight';
import { t, tf, type TermKey } from '../i18n';
import { samePoint } from '../geometry/sketch2d';
import { arcPoints, bulgeOf, xy, type Loop, type PlaneTransform } from '../model/profile';
import type { Point2 } from '../model/types';
import { fmtS, roundTo } from './format';
import { STARTS_NUMBER } from './calc';
import { parseNumbers, type LabelSpec, type NumberInput, type Overlays, type SnapMark, lineSnapLabel } from './overlays';
import type { OsnapKind } from '../geometry/osnap';
import type { Viewport } from './viewport';

export type TransformOp = 'move' | 'copy' | 'mirrorPick' | 'mirrorDraw' | 'rotate' | 'scale' | 'workPlane' | 'section' | 'elevation' | 'camera' | 'refPlane' | 'calibrate' | 'floorSlope' | 'floorFold' | 'floorPoint' | 'ceiling';
/** 두 점으로 선 하나를 정하는 도구 (선 양쪽으로 a→b) */
const LINE_OPS: readonly TransformOp[] = ['mirrorDraw', 'workPlane', 'section', 'elevation', 'camera', 'refPlane', 'calibrate', 'floorSlope', 'floorFold'];

/** 도구 옵션 (레빗: 대칭의 "복사" 기본 켬, 복사의 "다중") */
export interface TransformOptions {
  mirrorCopy: boolean;
  multiple: boolean;
  /** 이동: 붙은 벽을 떼고 고른 것만 (레빗 "분리") */
  detach: boolean;
  /** 회전: 원본을 두고 복사 (레빗 기본 끔) */
  rotateCopy: boolean;
}

export interface AxisEdge {
  readonly seg: Loop;
  readonly zs: readonly number[];
}

export interface TransformHost {
  readonly vp: Viewport;
  readonly overlays: Overlays;
  readonly numInput: NumberInput;
  toast(msg: string): void;
  ortho(): boolean;
  snapIncrement(): number;
  /** 화면 기준으로 움직이는 중 (정면·측면에서 볼 때: 가로 = 화면 오른쪽, 세로 = 높이) */
  readonly viewPlane?: boolean;
  /** 작업면 높이 */
  planeZ(): number;
  /** 끝점 스냅 후보 (x, y, 화면에 보일 z) */
  snapPoints(): readonly (readonly [number, number, number])[];
  /** 모서리의 중간점·중심점·사분점 (snapPoints와 같은 좌표) */
  osnaps?(): readonly { readonly p: readonly [number, number, number]; readonly kind: OsnapKind }[];
  /** 붙을 선: 옆에서 보이는 레벨 면(화면 기준으로 움직일 때)과 참조 평면 */
  levelLines?(): readonly SnapLine[];
  /** 목표점 p를 고쳐, 옮긴 물체의 면이 나란한 면에 붙게 한다. 가까운 면이 없으면 null */
  align?(anchor: Point2, p: Point2): Point2 | null;
  /** 대칭축으로 고를 수 있는 직선 변 */
  axisEdges(): readonly AxisEdge[];
  /** 미리보기 (null이면 지움) */
  preview(T: PlaneTransform | null, copies: number): void;
  /** 적용. copies = 0이면 제자리, n이면 복사 n개. 성공하면 true */
  commit(T: PlaneTransform, copies: number, op: TransformOp): boolean;
  /** 도구가 스스로 끝날 때 */
  done(): void;
  changed(): void;
}

const BLUE = 0x1f6fd1;
const ORTHO_TOL = (3 * Math.PI) / 180;

const OP_TERM: Record<TransformOp, TermKey> = {
  move: 'op.move',
  copy: 'op.copy',
  mirrorPick: 'op.mirrorPick',
  mirrorDraw: 'op.mirrorDraw',
  rotate: 'op.rotate',
  scale: 'op.scale',
  workPlane: 'op.workPlane',
  section: 'op.section',
  elevation: 'op.elevation', camera: 'op.camera',
  refPlane: 'op.refPlane',
  calibrate: 'op.calibrate',
  floorSlope: 'op.floorSlope',
  floorFold: 'op.floorFold',
  floorPoint: 'op.floorPoint',
  ceiling: 'op.ceiling',
};

export class TransformTool {
  /** 이동·복사: 기준점, 대칭-축 그리기: 첫 점 */
  private anchor: Point2 | null = null;
  /** 기준점이 작업면에서 떨어진 높이 (다른 꼭짓점에 스냅했을 때). 뷰를 돌려 작업면이 바뀌면 필요하다 */
  private anchorW = 0;
  private cursor: { p: Point2; snap: boolean; w: number; line?: LineSnap | null; mark?: SnapMark } | null = null;
  private hoverAxis: AxisEdge | null = null;
  protected readonly group = new THREE.Group();
  protected lastMouse = { x: 200, y: 200 };

  constructor(
    protected readonly host: TransformHost,
    readonly op: TransformOp,
    readonly options: TransformOptions,
    /** 작업면이 바뀌어 도구를 다시 만들 때 이어받는 기준점 (새 작업면 좌표) */
    anchor: readonly [number, number, number] | null = null,
  ) {
    if (anchor) {
      this.anchor = [anchor[0], anchor[1]];
      this.anchorW = anchor[2];
    }
    host.vp.scene.add(this.group);
    this.redraw();
  }

  get label(): string {
    return t(OP_TERM[this.op]);
  }

  /** 찍어 둔 기준점 (작업면 좌표 + 면에서 떨어진 높이) */
  get anchorPoint(): readonly [number, number, number] | null {
    return this.anchor && [this.anchor[0], this.anchor[1], this.anchorW];
  }

  dispose(): void {
    this.host.numInput.close();
    this.host.preview(null, 0);
    this.clearGroup();
    this.host.vp.scene.remove(this.group);
    this.host.overlays.clear();
    this.host.vp.requestRender();
  }

  hint(): string {
    switch (this.op) {
      case 'move':
      case 'copy':
        if (this.host.viewPlane) return t(this.anchor ? 'hint.op.viewTarget' : 'hint.op.viewBase');
        return t(this.anchor ? (this.op === 'move' ? 'hint.op.moveTarget' : 'hint.op.copyTarget') : 'hint.op.base');
      case 'mirrorPick':
        return t('hint.op.mirrorPick');
      case 'mirrorDraw':
        return t(this.anchor ? 'hint.op.mirrorDraw2' : 'hint.op.mirrorDraw1');
      case 'rotate':
        return ''; // RotateTool
      case 'scale':
        return ''; // ScaleTool
      case 'workPlane':
        return t(this.anchor ? 'hint.op.workPlane2' : 'hint.op.workPlane1');
      case 'section':
        return t(this.anchor ? 'hint.op.section2' : 'hint.op.section1');
      case 'elevation':
        return t(this.anchor ? 'hint.op.elevation2' : 'hint.op.elevation1');
      case 'camera':
        return t(this.anchor ? 'hint.op.camera2' : 'hint.op.camera1');
      case 'calibrate':
        return t(this.anchor ? 'hint.op.calibrate2' : 'hint.op.calibrate1');
      case 'floorSlope':
        return t(this.anchor ? 'hint.op.floorSlope2' : 'hint.op.floorSlope1');
      case 'floorFold':
        return t(this.anchor ? 'hint.op.floorFold2' : 'hint.op.floorFold1');
      case 'floorPoint':
        return t('hint.op.floorPoint');
      case 'ceiling':
        return t('hint.op.ceiling');
      case 'refPlane':
        return t(this.anchor ? 'hint.op.refPlane2' : 'hint.op.refPlane1');
    }
  }

  protected copies(): number {
    if (this.op === 'copy') return 1;
    if (this.op === 'move' || this.op === 'scale' || this.op === 'workPlane' || this.op === 'section' || this.op === 'elevation' || this.op === 'camera' || this.op === 'refPlane' || this.op === 'calibrate' || this.op === 'ceiling' || this.op.startsWith('floor')) return 0;
    if (this.op === 'rotate') return this.options.rotateCopy ? 1 : 0;
    return this.options.mirrorCopy ? 1 : 0;
  }

  /** 지금 커서 위치로 정해질 변환 */
  protected currentTransform(): PlaneTransform | null {
    if (this.op === 'mirrorPick') {
      const s = this.hoverAxis?.seg;
      return s ? { kind: 'mirror', a: xy(s[0]!), b: xy(s[1]!) } : null;
    }
    if (!this.anchor || !this.cursor || samePoint(this.anchor, this.cursor.p)) return null;
    if (LINE_OPS.includes(this.op)) return { kind: 'mirror', a: this.anchor, b: this.cursor.p };
    return { kind: 'move', d: [this.cursor.p[0] - this.anchor[0], this.cursor.p[1] - this.anchor[1]] };
  }

  // ───────── 점 찍기 (끝점 스냅 · Ortho · 스냅 증분) ─────────
  protected pointAt(ev: PointerEvent): { p: Point2; snap: boolean; w: number; line?: LineSnap | null; mark?: SnapMark } | null {
    const z = this.host.planeZ();
    const hit = this.host.vp.planePoint(ev, z);
    if (!hit) return null;
    const m = this.host.vp.local(ev);
    let best = 11;
    let p: [number, number] = [hit.x, hit.y];
    let snap = false;
    let w = z;
    const lines = this.host.levelLines?.() ?? [];
    for (const c of [...this.host.snapPoints(), ...refCrossings(lines).map((q) => [q[0], q[1], z] as const)]) {
      const s = this.host.vp.toScreen(c[0], c[1], c[2]);
      const d = Math.hypot(s.x - m.x, s.y - m.y);
      if (d < best) {
        best = d;
        p = [c[0], c[1]];
        snap = true;
        w = c[2];
      }
    }
    // 끝점이 없으면 중간점·중심점·사분점
    let mark: SnapMark | undefined;
    if (!snap) {
      for (const o of this.host.osnaps?.() ?? []) {
        const s = this.host.vp.toScreen(o.p[0], o.p[1], o.p[2]);
        const d = Math.hypot(s.x - m.x, s.y - m.y);
        if (d < best) [best, p, snap, w, mark] = [d, [o.p[0], o.p[1]], true, o.p[2], o.kind];
      }
    }
    const inc = this.host.snapIncrement();
    const a = this.anchor;
    let line: LineSnap | null = null;
    if (!snap) {
      let ortho: number | null = null;
      if (!a) p = [roundTo(p[0], inc), roundTo(p[1], inc)];
      else {
        const dx = p[0] - a[0];
        const dy = p[1] - a[1];
        const raw = Math.atan2(dy, dx);
        let ang = raw;
        if (this.host.ortho() !== ev.shiftKey) {
          const nn = Math.round(raw / (Math.PI / 4)) * (Math.PI / 4);
          if (Math.abs(raw - nn) < ORTHO_TOL) ortho = ang = nn;
        }
        const len = roundTo(Math.hypot(dx, dy) * Math.cos(raw - ang), inc);
        p = [roundTo(a[0] + len * Math.cos(ang), 0), roundTo(a[1] + len * Math.sin(ang), 0)];
        if (Math.abs(Math.sin(ang)) < 1e-9) p[1] = a[1];
        if (Math.abs(Math.cos(ang)) < 1e-9) p[0] = a[0];
      }
      line = snapToLines({
        lines,
        mouse: m,
        at: [hit.x, hit.y],
        toScreen: (q) => this.host.vp.toScreen(q[0], q[1], z),
        anchor: a,
        ortho,
        increment: inc,
        skipAnchorLine: true,
      });
      if (line) p = [roundTo(line.p[0], 0), roundTo(line.p[1], 0)];
    }
    // 옮기는 면이 나란한 면에 가까우면 딱 붙는다 (참조 평면)
    const near = a && !snap ? this.host.align?.(a, p) : null;
    if (near) return { p: near, snap: true, w: z, mark: 'face' };
    return { p, snap, w, line, ...(mark ? { mark } : {}) };
  }

  private axisAt(ev: PointerEvent): AxisEdge | null {
    const m = this.host.vp.local(ev);
    let best = 8;
    let res: AxisEdge | null = null;
    for (const e of this.host.axisEdges()) {
      const a = e.seg[0]!;
      const b = e.seg[1]!;
      for (const z of [...e.zs, this.host.planeZ()]) {
        const s0 = this.host.vp.toScreen(a[0], a[1], z);
        const s1 = this.host.vp.toScreen(b[0], b[1], z);
        const vx = s1.x - s0.x;
        const vy = s1.y - s0.y;
        const L2 = vx * vx + vy * vy || 1;
        const tt = Math.min(1, Math.max(0, ((m.x - s0.x) * vx + (m.y - s0.y) * vy) / L2));
        const d = Math.hypot(s0.x + vx * tt - m.x, s0.y + vy * tt - m.y);
        if (d < best) {
          best = d;
          res = e;
        }
      }
    }
    return res;
  }

  // ───────── 입력 ─────────
  pointerMove(ev: PointerEvent): void {
    this.lastMouse = this.host.vp.local(ev);
    if (this.op === 'mirrorPick') this.hoverAxis = this.axisAt(ev);
    else this.cursor = this.pointAt(ev);
    this.host.preview(this.op === 'ceiling' ? this.cursor && { kind: 'move', d: this.cursor.p } : this.currentTransform(), this.copies());
    this.redraw();
  }

  pointerDown(ev: PointerEvent): void {
    this.host.numInput.close();
    if (this.op === 'mirrorPick') {
      this.hoverAxis = this.axisAt(ev);
      if (!this.hoverAxis) return this.host.toast(t('op.msg.pickAxis'));
      return this.finish();
    }
    const pt = this.pointAt(ev);
    if (!pt) return this.host.toast(t('sketch.msg.planeParallel'));
    this.place(pt.p, pt.w);
  }

  /** 점 하나 확정 (마우스·숫자 입력 공통) */
  private place(p: Point2, w = this.host.planeZ()): void {
    if (this.op === 'floorPoint' || this.op === 'ceiling') {
      // 점 하나마다 적용하고 도구는 그대로
      this.host.commit({ kind: 'move', d: p }, 0, this.op);
      return this.host.changed();
    }
    if (!this.anchor) {
      this.anchor = p;
      this.anchorW = w;
      this.cursor = { p, snap: false, w };
      this.redraw();
      this.host.changed();
      return;
    }
    if (samePoint(this.anchor, p)) return this.host.toast(t('op.msg.samePoint'));
    this.cursor = { p, snap: false, w };
    this.finish();
  }

  protected finish(): void {
    const T = this.currentTransform();
    if (!T) return;
    const ok = this.host.commit(T, this.copies(), this.op);
    if (!ok) return;
    if (this.op === 'floorFold') {
      this.anchor = null; // 이어서 다음 접는 선
      this.redraw();
      return this.host.changed();
    }
    if (this.op === 'copy' && this.options.multiple) {
      // 다중 복사: 기준점은 그대로, 클릭할 때마다 원본을 그 위치로 하나씩 복사
      this.host.preview(null, 0);
      this.redraw();
      this.host.changed();
      return;
    }
    this.host.done();
  }

  /** 우클릭·Esc: 찍은 점 취소, 없으면 도구 끝 */
  cancelStep(): void {
    if (this.anchor) {
      this.anchor = null;
      this.host.preview(null, 0);
      this.redraw();
      this.host.changed();
    } else this.host.done();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    if (e.key === 'Escape') {
      this.cancelStep();
      return true;
    }
    if (STARTS_NUMBER.test(e.key) && this.op !== 'mirrorPick') {
      const ph = this.host.viewPlane ? t(this.anchor ? 'op.input.viewTarget' : 'op.input.viewBase') : t(this.anchor ? (LINE_OPS.includes(this.op) ? 'op.input.axis2' : 'op.input.target') : 'op.input.base');
      this.host.numInput.open(this.lastMouse, { width: this.host.vp.width, height: this.host.vp.height }, e.key, ph, (v) => this.applyNumeric(v));
      return true;
    }
    return false;
  }

  applyNumeric(str: string): void {
    if (!str.trim()) return;
    const parsed = parseNumbers(str);
    if (!parsed) return this.host.toast(t('sketch.msg.badNumber'));
    const { values, relative } = parsed;
    const a = this.anchor;
    if (values.length === 2) {
      const [x, y] = values as [number, number];
      if (relative) {
        if (!a) return this.host.toast(t('sketch.msg.noAnchor'));
        return this.place([roundTo(a[0] + x, 0), roundTo(a[1] + y, 0)]);
      }
      return this.place([roundTo(x, 0), roundTo(y, 0)]);
    }
    if (values.length === 1) {
      if (!a) return this.host.toast(t('sketch.msg.firstPointXY'));
      // 거리: 커서 방향(없으면 +X)
      let d: Point2 = [1, 0];
      const c = this.cursor?.p;
      if (c && !samePoint(c, a)) {
        const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
        d = [(c[0] - a[0]) / l, (c[1] - a[1]) / l];
      }
      return this.place([roundTo(a[0] + d[0] * values[0]!, 0), roundTo(a[1] + d[1] * values[0]!, 0)]);
    }
    this.host.toast(t('sketch.msg.tooManyValues'));
  }

  // ───────── 그리기 ─────────
  protected clearGroup(): void {
    for (const c of this.group.children.slice()) {
      this.group.remove(c);
      const o = c as THREE.Line;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }

  protected line(pts: readonly Point2[], z: number, dashed = false, opacity = 1): void {
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p[0], p[1], z)));
    const wpp = this.host.vp.worldPerPixel();
    const common = { color: BLUE, depthTest: false, transparent: true, opacity };
    const m = dashed ? new THREE.LineDashedMaterial({ ...common, dashSize: 6 * wpp, gapSize: 4 * wpp }) : new THREE.LineBasicMaterial(common);
    const o = new THREE.Line(g, m);
    if (dashed) o.computeLineDistances();
    o.renderOrder = 12;
    this.group.add(o);
  }

  redraw(): void {
    this.clearGroup();
    const z = this.host.planeZ();
    const labels: LabelSpec[] = [];
    const a = this.anchor;
    const c = this.cursor?.p;
    if (a) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a[0], a[1], z)]);
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: BLUE, size: 9, sizeAttenuation: false, depthTest: false }));
      pts.renderOrder = 13;
      this.group.add(pts);
    }
    if (a && c && !samePoint(a, c)) {
      if (this.op === 'section' || this.op === 'elevation') {
        // 바라보는 쪽(진행 방향의 왼쪽)을 화살표로
        const { u, look } = sectionFrame([a, c]);
        const px = this.host.vp.worldPerPixel();
        const at = (p: Point2, x: number, y: number): Point2 => [p[0] + (u[0] * x + look[0] * y) * px, p[1] + (u[1] * x + look[1] * y) * px];
        this.line([a, c], z);
        for (const p of [a, c]) {
          this.line([p, at(p, 0, 34)], z);
          this.line([at(p, -6, 24), at(p, 0, 34), at(p, 6, 24)], z);
        }
        labels.push({ text: fmtS(Math.hypot(c[0] - a[0], c[1] - a[1])), x: (a[0] + c[0]) / 2, y: (a[1] + c[1]) / 2, z });
      } else if (this.op === 'camera') {
        // 눈에서 볼 곳까지와 화각의 부채꼴
        const k = 18 / DEFAULT_LENS;
        const [dx, dy] = [c[0] - a[0], c[1] - a[1]];
        const [l, r]: [Point2, Point2] = [[c[0] - dy * k, c[1] + dx * k], [c[0] + dy * k, c[1] - dx * k]];
        this.line([a, c], z, true);
        this.line([a, l, r, a], z);
        labels.push({ text: fmtS(Math.hypot(dx, dy)), x: (a[0] + c[0]) / 2, y: (a[1] + c[1]) / 2, z });
      } else if (LINE_OPS.includes(this.op)) {
        const dx = c[0] - a[0];
        const dy = c[1] - a[1];
        const F = (this.host.vp.view.halfHeight * 6) / Math.hypot(dx, dy);
        this.line([[a[0] - dx * F, a[1] - dy * F], [a[0] + dx * F, a[1] + dy * F]], z, true, 0.7);
      } else {
        this.line([a, c], z, true);
        const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
        let deg = (Math.atan2(c[1] - a[1], c[0] - a[0]) * 180) / Math.PI;
        if (deg < 0) deg += 360;
        labels.push({ text: tf('op.label.distance', { d: fmtS(len), a: fmtS(deg) }), x: (a[0] + c[0]) / 2, y: (a[1] + c[1]) / 2, z });
      }
    }
    if (this.op === 'mirrorPick' && this.hoverAxis) {
      const s = this.hoverAxis.seg;
      const a0 = xy(s[0]!);
      const b0 = xy(s[1]!);
      const pts: Point2[] = [a0, ...(bulgeOf(s[0]!) ? arcPoints(s[0]!, s[1]!, bulgeOf(s[0]!)) : []), b0];
      for (const zz of this.hoverAxis.zs) addHighlight(this.group, pts, zz, 'hover', this.host.vp); // 대칭 축으로 쓸 선 강조
      const dx = b0[0] - a0[0];
      const dy = b0[1] - a0[1];
      const F = (this.host.vp.view.halfHeight * 6) / Math.hypot(dx, dy);
      this.line([[a0[0] - dx * F, a0[1] - dy * F], [a0[0] + dx * F, a0[1] + dy * F]], z, true, 0.6);
    }
    const ls = this.cursor?.line;
    if (ls && c) {
      if (ls.line.infinite) this.line([[c[0] - 1e5, c[1]], [c[0] + 1e5, c[1]]], z, true, 0.45);
      labels.push(lineSnapLabel(ls, c, z));
    }
    const snap = this.cursor?.snap || ls ? this.cursor!.p : null;
    const mark = this.cursor?.mark ?? ls?.kind;
    if (this.cursor?.mark) labels.push({ text: t(`snap.${this.cursor.mark}`), x: this.cursor.p[0], y: this.cursor.p[1], z, kind: 'ang', dx: 34, dy: 18 });
    this.host.overlays.set(labels, snap ? [snap[0], snap[1], z] : null, mark);
    this.host.vp.requestRender();
  }
}
