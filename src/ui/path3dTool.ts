// 3D 경로 도구: 난간처럼 높이가 바뀌는 스윕 경로를 3D 뷰에서 그리고 고친다 (결정사항 2026-12-22 (4)).
// - 클릭 = 점 더하기. 모델 꼭짓점 > 모서리 위 > 앞 점에서 X·Y·Z 방향 > 앞 점 높이의 수평면 차례로 붙는다.
// - 숫자: "길이"(커서 방향) · "x,y,z" · "@dx,dy,dz". 속성창 표에서 점마다 좌표를 고친다.
// - Enter = 완료(단면으로), Esc·우클릭 = 그리기 멈춤 → 한 번 더 = 그만두기. 자체 실행 취소.
import * as THREE from 'three';
import { snapToLines, type LineSnap } from '../geometry/lineSnap';
import { edgePolyline, type ModelEdge } from '../geometry/modelEdges';
import { path3dPolyline, pathEdges } from '../geometry/path3d';
import type { Vec3 } from '../geometry/workPlane';
import { t, tf } from '../i18n';
import { checkPath3d } from '../model/forms';
import type { Path3D, Point3 } from '../model/types';
import { roundInput } from '../model/units';
import { fmtS, roundTo } from './format';
import { STARTS_NUMBER } from './calc';
import { lineSnapLabel, parseNumbers, type LabelSpec, type NumberInput, type Overlays } from './overlays';
import type { Viewport } from './viewport';

export interface Path3DHost {
  readonly vp: Viewport;
  readonly overlays: Overlays;
  readonly numInput: NumberInput;
  toast(msg: string): void;
  ortho(): boolean;
  snapIncrement(): number;
  /** 스냅할 모델 모서리 (절대 좌표) */
  edges(): ModelEdge[];
  /** 마우스 근처의 링크 파일 모서리 */
  nearEdges?(): ModelEdge[];
  /** 레벨 (절대 높이). 옆에서 보거나 위아래로 그을 때 그 높이에 붙는다 */
  levels(): readonly { readonly name: string; readonly elevation: number }[];
  /** 요소 기준면 높이. 경로의 z는 여기서 잰다 */
  readonly baseZ: number;
  done(path: Path3D): void;
  cancel(): void;
  changed(): void;
}

interface State {
  readonly points: readonly Point3[];
  readonly arcs: NonNullable<Path3D['arcs']>;
  readonly closed: boolean;
}
type SnapKind = 'vertex' | 'edge' | 'axis' | 'plane' | 'level';

interface Cursor {
  p: Point3;
  kind: SnapKind;
  axis?: number;
  /** 붙은 레벨 면 */
  level?: LineSnap;
}

const COLOR = 0xc800c8;
const AXIS_COLORS = [0xe03131, 0x2f9e44, 0x1c7ed6];
const SNAP_PX = 11;
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const r3 = (p: Vec3): Point3 => [roundInput(p[0]), roundInput(p[1]), roundInput(p[2])];

export class Path3DTool {
  readonly op = 'path3d' as const;
  private s: State;
  private readonly undoStack: State[] = [];
  private readonly redoStack: State[] = [];
  /** 끝에 이어 그리는 중 */
  drawing: boolean;
  private cursor: Cursor | null = null;
  private lastMouse = { x: 200, y: 200 };
  private readonly group = new THREE.Group();
  private readonly modelLines: Vec3[][];
  private readonly modelVertices: Vec3[];
  private get lines(): Vec3[][] {
    return [...this.modelLines, ...this.near().map((e) => edgePolyline(e).map(this.local))];
  }
  private get vertices(): Vec3[] {
    return [...this.modelVertices, ...this.near().flatMap((e) => [this.local(e.pts[0]!), this.local(e.pts.at(-1)!)])];
  }
  private near(): ModelEdge[] {
    return this.host.nearEdges?.() ?? [];
  }
  private readonly local = (p: Vec3): Vec3 => [p[0], p[1], p[2] - this.host.baseZ];

  constructor(
    private readonly host: Path3DHost,
    initial: Path3D | null,
  ) {
    this.s = { points: initial?.points ?? [], arcs: initial?.arcs ?? [], closed: !!initial?.closed };
    this.drawing = !initial;
    const edges = host.edges();
    this.modelLines = edges.map((e) => edgePolyline(e).map(this.local));
    this.modelVertices = edges.flatMap((e) => [this.local(e.pts[0]!), this.local(e.pts.at(-1)!)]);
    host.vp.scene.add(this.group);
    this.redraw();
  }

  get label(): string {
    return t('op.path3d');
  }
  get points(): readonly Point3[] {
    return this.s.points;
  }
  get closed(): boolean {
    return this.s.closed;
  }
  /** 지금까지 그린 경로 (자동 저장용) */
  get draft(): { path: Path3D; drawing: boolean } {
    const { points, arcs, closed } = this.s;
    return { path: { points, ...(arcs.length ? { arcs } : {}), ...(closed ? { closed: true as const } : {}) }, drawing: this.drawing };
  }

  hint(): string {
    if (!this.drawing) return t(this.s.closed ? 'hint.path3d.closed' : 'hint.path3d.stopped');
    return t(this.s.points.length ? 'hint.path3d.next' : 'hint.path3d.start');
  }

  dispose(): void {
    this.host.numInput.close();
    this.clear();
    this.host.vp.scene.remove(this.group);
    this.host.overlays.clear();
    this.host.vp.requestRender();
  }

  // ───────── 상태 ─────────
  private apply(next: State): void {
    this.undoStack.push(this.s);
    this.redoStack.length = 0;
    this.s = next;
    this.after();
  }
  private after(): void {
    this.cursor = null;
    if (this.s.closed) this.drawing = false;
    this.redraw();
    this.host.changed();
  }
  private step(from: State[], to: State[]): void {
    const s = from.pop();
    if (!s) return;
    to.push(this.s);
    this.s = s;
    if (!s.points.length) this.drawing = true;
    this.after();
  }

  private addPoint(p: Point3): void {
    const { points } = this.s;
    const last = points.at(-1);
    if (last && dist(last, p) < 0.01) return;
    if (points.length >= 3 && dist(points[0]!, p) < 0.01) return this.apply({ ...this.s, closed: true });
    if (points.some((q, i) => i < points.length - 1 && dist(q, p) < 0.01)) return this.host.toast(t('msg.path3dRepeat'));
    this.apply({ ...this.s, points: [...points, p] });
  }

  /** 속성창: 점 i의 좌표. 원호의 끝이면 가운데 점도 절반만큼 따라간다 */
  setPoint(i: number, p: Vec3): void {
    const old = this.s.points[i];
    if (!old) return;
    if (!p.every(Number.isFinite)) return this.host.toast(t('msg.needNumber'));
    const q = r3(p);
    const n = this.s.points.length;
    const arcs = this.s.arcs.map((a) =>
      a.edge === i || (a.edge + 1) % n === i ? { edge: a.edge, mid: [0, 1, 2].map((k) => a.mid[k]! + (q[k]! - old[k]!) / 2) as unknown as Point3 } : a,
    );
    this.apply({ ...this.s, points: this.s.points.map((x, k) => (k === i ? q : x)), arcs });
  }

  /** 점 지우기: 양옆 변이 직선 하나로 이어진다 */
  removePoint(i: number): void {
    const n = this.s.points.length;
    const prev = (i - 1 + n) % n;
    const arcs = this.s.arcs.filter((a) => a.edge !== i && a.edge !== prev).map((a) => (a.edge > i ? { ...a, edge: a.edge - 1 } : a));
    this.apply({ points: this.s.points.filter((_, k) => k !== i), arcs, closed: this.s.closed && n > 3 });
  }

  /** 직선 변 i의 가운데에 점 넣기 */
  splitEdge(i: number): void {
    const { points } = this.s;
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    if (this.s.arcs.some((x) => x.edge === i)) return this.host.toast(t('msg.path3dArcSplit'));
    const m = r3([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
    this.apply({ ...this.s, points: [...points.slice(0, i + 1), m, ...points.slice(i + 1)], arcs: this.s.arcs.map((x) => (x.edge > i ? { ...x, edge: x.edge + 1 } : x)) });
  }

  resume(): void {
    if (this.s.closed) return;
    this.drawing = true;
    this.redraw();
    this.host.changed();
  }

  finish(): void {
    const { points, arcs, closed } = this.s;
    const path: Path3D = { points, ...(arcs.length ? { arcs } : {}), ...(closed ? { closed: true as const } : {}) };
    const bad = checkPath3d(path);
    if (bad) return this.host.toast(t(points.length < 2 ? 'sketch.error.noPath' : bad[0] === 'sweep.reverse' ? 'msg.path3dReverse' : 'sketch.error.invalid'));
    this.host.done(path);
  }

  // ───────── 점 찍기 ─────────
  private screen(p: Vec3) {
    return this.host.vp.toScreen(p[0], p[1], p[2] + this.host.baseZ);
  }

  private pointAt(ev: PointerEvent): Cursor | null {
    const { vp } = this.host;
    const m = vp.local(ev);
    const inc = this.host.snapIncrement();
    const last = this.s.points.at(-1);
    const ray = vp.ray(ev);
    const fwd = ray.direction;
    // 화면에서 가까운 점, 거의 같으면(3 px) 앞에 있는 것
    let best: { p: Vec3; d: number; depth: number } | null = null;
    const consider = (p: Vec3, d: number) => {
      const depth = p[0] * fwd.x + p[1] * fwd.y + p[2] * fwd.z;
      if (!best || d < best.d - 3 || (d < best.d + 3 && depth < best.depth)) best = { p, d, depth };
    };
    for (const p of [...this.vertices, ...this.s.points]) {
      const q = this.screen(p);
      const d = Math.hypot(q.x - m.x, q.y - m.y);
      if (d < SNAP_PX) consider(p, d);
    }
    if (best) return { p: r3((best as { p: Vec3 }).p), kind: 'vertex' };
    for (const l of this.lines) {
      for (let i = 1; i < l.length; i++) {
        const [a, b] = [l[i - 1]!, l[i]!];
        const [sa, sb] = [this.screen(a), this.screen(b)];
        const [vx, vy] = [sb.x - sa.x, sb.y - sa.y];
        const k = Math.min(1, Math.max(0, ((m.x - sa.x) * vx + (m.y - sa.y) * vy) / (vx * vx + vy * vy || 1)));
        const d = Math.hypot(sa.x + vx * k - m.x, sa.y + vy * k - m.y);
        if (d < 7) consider([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k], d);
      }
    }
    if (best) return { p: r3((best as { p: Vec3 }).p), kind: 'edge' };
    const side = last && Math.abs(fwd.z) < 0.02 ? this.sidePoint(ev, last) : null;
    if (side?.level) return side;
    if (last && this.host.ortho() !== ev.shiftKey) {
      // 앞 점에서 X·Y·Z 방향 (화면에서 9 px 안)
      let hit: { d: number; axis: number; len: number } | null = null;
      const s0 = this.screen(last);
      const wpp = vp.worldPerPixel();
      for (let axis = 0; axis < 3; axis++) {
        const e = [0, 0, 0];
        e[axis] = 100 * wpp;
        const s1 = this.screen([last[0] + e[0]!, last[1] + e[1]!, last[2] + e[2]!]);
        const [vx, vy] = [s1.x - s0.x, s1.y - s0.y];
        const L = Math.hypot(vx, vy);
        if (L < 15) continue; // 이 뷰에서 거의 점으로 보이는 축
        const k = ((m.x - s0.x) * vx + (m.y - s0.y) * vy) / (L * L);
        const d = Math.abs((m.x - s0.x) * vy - (m.y - s0.y) * vx) / L;
        if (d < 9 && d < (hit?.d ?? Infinity)) hit = { d, axis, len: roundTo(k * 100 * wpp, inc) };
      }
      if (hit) {
        const p: [number, number, number] = [last[0], last[1], last[2]];
        p[hit.axis]! += hit.len;
        if (hit.axis === 2) {
          // 위아래로 긋다가 레벨 높이 가까이면 그 레벨에
          for (const l of this.host.levels()) {
            const z = l.elevation - this.host.baseZ;
            const s = this.screen([last[0], last[1], z]);
            if (Math.abs(z - last[2]) < 0.01 || Math.hypot(s.x - m.x, s.y - m.y) > SNAP_PX) continue;
            return { p: r3([last[0], last[1], z]), kind: 'axis', axis: 2, level: { p: [0, z], kind: 'perp', line: { seg: [], name: l.name } } };
          }
        }
        return { p: r3(p), kind: 'axis', axis: hit.axis };
      }
    }
    if (side) return side;
    const z = last?.[2] ?? 0;
    const g = vp.planePoint(ev, z + this.host.baseZ);
    return g ? { p: r3([roundTo(g.x, inc), roundTo(g.y, inc), z]), kind: 'plane' } : null;
  }

  /**
   * 옆에서 볼 때(카메라가 수평): 앞 점을 지나 화면과 나란한 수직면 위의 점. 깊이는 앞 점 그대로다.
   * 레벨 면은 가로선으로 보이므로 거기에 직각·근처점으로 붙는다.
   */
  private sidePoint(ev: PointerEvent, last: Point3): Cursor | null {
    const { vp } = this.host;
    const { right } = vp.axes();
    const L = Math.hypot(right.x, right.y);
    const u = [right.x / L, right.y / L] as const;
    const ray = vp.ray(ev);
    const n = new THREE.Vector3(u[1], -u[0], 0);
    const hit = ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(last[0], last[1], 0)), new THREE.Vector3());
    if (!hit) return null;
    const inc = this.host.snapIncrement();
    // 면 좌표: x = 앞 점에서 화면 오른쪽으로, y = 높이
    const at = [(hit.x - last[0]) * u[0] + (hit.y - last[1]) * u[1], hit.z - this.host.baseZ] as const;
    const world = (x: number, y: number): Point3 => r3([last[0] + u[0] * x, last[1] + u[1] * x, y]);
    const level = snapToLines({
      lines: this.host.levels().map((l) => ({ seg: [[0, l.elevation - this.host.baseZ], [1000, l.elevation - this.host.baseZ]], infinite: true, name: l.name })),
      mouse: vp.local(ev),
      at,
      toScreen: (p) => this.screen(world(p[0], p[1])),
      anchor: [0, last[2]],
      increment: inc,
      skipAnchorLine: true,
    });
    if (level) return { p: world(level.p[0], level.p[1]), kind: 'level', level };
    return { p: world(roundTo(at[0], inc), roundTo(at[1], inc)), kind: 'plane' };
  }

  pointerMove(ev: PointerEvent): void {
    this.lastMouse = this.host.vp.local(ev);
    if (!this.drawing) return;
    this.cursor = this.pointAt(ev);
    this.redraw();
  }

  pointerDown(ev: PointerEvent): void {
    this.host.numInput.close();
    if (!this.drawing) return;
    const c = this.pointAt(ev);
    if (!c) return this.host.toast(t('sketch.msg.planeParallel'));
    this.addPoint(c.p);
  }

  cancelStep(): void {
    if (this.drawing && this.s.points.length) {
      this.drawing = false;
      this.cursor = null;
      this.redraw();
      this.host.changed();
    } else this.host.cancel();
  }

  keyDown(e: KeyboardEvent): boolean {
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z' && !e.shiftKey) this.step(this.undoStack, this.redoStack);
      else if (key === 'y' || key === 'z') this.step(this.redoStack, this.undoStack);
      else return false;
      return true;
    }
    if (e.key === 'Escape') this.cancelStep();
    else if (e.key === 'Enter') this.finish();
    else if (STARTS_NUMBER.test(e.key) && this.drawing)
      this.host.numInput.open(this.lastMouse, { width: this.host.vp.width, height: this.host.vp.height }, e.key, t(this.s.points.length ? 'path3d.input.next' : 'path3d.input.start'), (v) => this.applyNumeric(v));
    else return false;
    return true;
  }

  applyNumeric(str: string): void {
    if (!str.trim()) return;
    const parsed = parseNumbers(str);
    if (!parsed) return this.host.toast(t('sketch.msg.badNumber'));
    const { values: v, relative } = parsed;
    const last = this.s.points.at(-1);
    if (v.length === 2 || v.length === 3) {
      if (relative) {
        if (!last) return this.host.toast(t('sketch.msg.noAnchor'));
        return this.addPoint(r3([last[0] + v[0]!, last[1] + v[1]!, last[2] + (v[2] ?? 0)]));
      }
      return this.addPoint(r3([v[0]!, v[1]!, v[2] ?? last?.[2] ?? 0]));
    }
    if (v.length !== 1) return this.host.toast(t('sketch.msg.tooManyValues'));
    const c = this.cursor?.p;
    if (!last || !c || dist(c, last) < 0.01) return this.host.toast(t(last ? 'msg.path3dDirection' : 'sketch.msg.firstPointXY'));
    const k = v[0]! / dist(c, last);
    this.addPoint(r3([last[0] + (c[0] - last[0]) * k, last[1] + (c[1] - last[1]) * k, last[2] + (c[2] - last[2]) * k]));
  }

  // ───────── 그리기 ─────────
  private clear(): void {
    for (const c of this.group.children.slice()) {
      this.group.remove(c);
      const o = c as THREE.Line;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }

  private line(pts: readonly Vec3[], color: number, dashed = false, opacity = 1, order = 12): void {
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2] + this.host.baseZ)));
    const w = this.host.vp.worldPerPixel();
    const c = { color, depthTest: false, transparent: true, opacity };
    const o = new THREE.Line(g, dashed ? new THREE.LineDashedMaterial({ ...c, dashSize: 5 * w, gapSize: 4 * w }) : new THREE.LineBasicMaterial(c));
    if (dashed) o.computeLineDistances();
    o.renderOrder = order;
    this.group.add(o);
  }

  redraw(): void {
    this.clear();
    const { points, arcs, closed } = this.s;
    const labels: LabelSpec[] = [];
    if (points.length >= 2) this.line(path3dPolyline({ points, arcs, ...(closed ? { closed: true as const } : {}) }), COLOR);
    // 높이를 알아보게 점마다 기준면까지 내린 선과 높이 표시
    for (const p of points) if (Math.abs(p[2]) > 0.01) this.line([p, [p[0], p[1], 0]], 0x8d969e, true, 0.6, 8);
    points.forEach((p, i) => labels.push({ text: `P${i + 1} · ${p[2] > 0 ? '+' : ''}${fmtS(p[2])}`, x: p[0], y: p[1], z: p[2] + this.host.baseZ, kind: 'ang', dx: 30, dy: -14 }));
    const c = this.cursor;
    const last = points.at(-1);
    const dots: Vec3[] = [...points];
    if (this.drawing && c) {
      dots.push(c.p);
      if (last && dist(last, c.p) > 0.01) {
        this.line([last, c.p], c.kind === 'axis' ? AXIS_COLORS[c.axis!]! : COLOR, c.kind !== 'axis', 0.9);
        const run = Math.hypot(c.p[0] - last[0], c.p[1] - last[1]);
        const rise = c.p[2] - last[2];
        const at = { x: (last[0] + c.p[0]) / 2, y: (last[1] + c.p[1]) / 2, z: (last[2] + c.p[2]) / 2 + this.host.baseZ };
        const slope = run > 0.01 && Math.abs(rise) > 0.01 ? ` · ${tf('path3d.slope', { a: fmtS((Math.atan2(rise, run) * 180) / Math.PI) })}` : '';
        labels.push({ text: `${fmtS(dist(last, c.p))}${slope}`, ...at, kind: 'grip' });
      }
    }
    if (this.drawing && c?.level) labels.push(lineSnapLabel(c.level, [c.p[0], c.p[1]], c.p[2] + this.host.baseZ));
    if (dots.length) {
      const g = new THREE.BufferGeometry().setFromPoints(dots.map((p) => new THREE.Vector3(p[0], p[1], p[2] + this.host.baseZ)));
      const o = new THREE.Points(g, new THREE.PointsMaterial({ color: COLOR, size: 7, sizeAttenuation: false, depthTest: false }));
      o.renderOrder = 13;
      this.group.add(o);
    }
    this.host.overlays.set(labels, this.drawing && (c?.kind === 'vertex' || c?.kind === 'edge' || c?.level) ? [c.p[0], c.p[1], c.p[2] + this.host.baseZ] : null);
    this.host.vp.requestRender();
  }

  /** 전체 보기 범위 */
  bounds(): THREE.Vector3[] {
    return this.s.points.map((p) => new THREE.Vector3(p[0], p[1], p[2] + this.host.baseZ));
  }

  /** 변 i의 길이·경사 (속성창) */
  edgeInfo(i: number): string {
    const { points, arcs, closed } = this.s;
    const e = pathEdges({ points, arcs, ...(closed ? { closed: true as const } : {}) })[i];
    if (!e) return '';
    if (e.m) return t('props.arc');
    const run = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
    const rise = e.b[2] - e.a[2];
    return `${fmtS(dist(e.a, e.b))}${Math.abs(rise) > 0.01 ? ` · ${tf('path3d.slope', { a: fmtS((Math.atan2(rise, run) * 180) / Math.PI) })}` : ''}`;
  }
}
