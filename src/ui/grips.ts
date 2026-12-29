// 면 그립: 선택한 요소의 면 중심에 바깥 법선 방향 화살표.
// 윗면 = 높이, 아랫면 = 기준 간격띄우기(윗면 고정), 옆면 = 변 평행 이동(사선과 호 포함), 원통면 = 반지름.
// 작업면에 그린 익스트루전은 그 면의 좌표(frame)로 다룬다.
// 드래그 중에는 메시만 미리보기, 놓을 때 extrusion.edit 명령 1회. 클릭(드래그 없음)은 거리 입력.
import * as THREE from 'three';
import { t, tf, type TermKey } from '../i18n';
import { edgeFace, pushLoopEdge } from '../geometry/pushLoop';
import { circleInfo, scaleCircle } from '../geometry/sketch2d';
import { dirToWorld, toWorld, type Frame } from '../geometry/workPlane';
import type { GlobalId } from '../model/globalId';
import { arcInfo, arcMid, bulgeOf, tessellateLoop, type LoopVertex } from '../model/profile';
import { fmtS, roundTo } from './format';
import type { ExtrusionShape } from './modelView';
import type { LabelSpec } from './overlays';
import { viewDirection, type Viewport } from './viewport';

export type FaceKey = 'top' | 'bottom' | 'radius' | number;

export interface Face {
  readonly key: FaceKey;
  readonly p: THREE.Vector3;
  readonly n: THREE.Vector3;
}

/** 그립 결과: 바뀐 형상 + 기준 간격띄우기 변화량 */
export interface GripEdit {
  readonly shape: ExtrusionShape;
  /** 바닥이 옮겨졌을 때 기준 간격띄우기에 더할 값 */
  readonly baseDelta: number;
  /** 잡은 면이 결과 형상에서 어느 면인가 (윗면을 바닥 아래로 끌면 아랫면이 된다) */
  readonly key: FaceKey;
}

const GRIP_SVG =
  '<svg viewBox="-11 -11 22 22"><path d="M10 0L-7-7L-3 0L-7 7Z" fill="#1f6fd1" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';

function insidePolygon(pt: readonly [number, number], pts: readonly (readonly [number, number])[]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a[1] > pt[1] !== b[1] > pt[1] && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** 면 중심: 무게중심이 밖이면 내부에서 가장 큰 삼각형의 중심 */
function interiorPoint(pts: readonly (readonly [number, number])[]): [number, number] {
  let A = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    const cr = p[0] * q[1] - q[0] * p[1];
    A += cr;
    cx += (p[0] + q[0]) * cr;
    cy += (p[1] + q[1]) * cr;
  }
  cx /= 3 * A;
  cy /= 3 * A;
  if (insidePolygon([cx, cy], pts)) return [cx, cy];
  let best: [number, number] = [cx, cy];
  let ba = -1;
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p[0], p[1])), [])) {
    const a = pts[i!]!;
    const b = pts[j!]!;
    const c = pts[k!]!;
    const ar = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
    if (ar > ba) {
      ba = ar;
      best = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
    }
  }
  return best;
}

/** 그립을 붙일 면들 (형상의 좌표). 스플라인과 그 옆 변에는 없다 */
export function faceList(shape: ExtrusionShape): Face[] {
  const { loop, baseZ, height } = shape;
  const m = loop.length;
  const c = interiorPoint(tessellateLoop(loop));
  const zm = baseZ + height / 2;
  const faces: Face[] = [
    { key: 'top', p: new THREE.Vector3(c[0], c[1], baseZ + height), n: new THREE.Vector3(0, 0, 1) },
    { key: 'bottom', p: new THREE.Vector3(c[0], c[1], baseZ), n: new THREE.Vector3(0, 0, -1) },
  ];
  const circle = circleInfo(loop);
  if (circle) {
    const mp = arcMid(loop[0]!, loop[1 % m]!, bulgeOf(loop[0]!));
    faces.push({
      key: 'radius',
      p: new THREE.Vector3(mp[0], mp[1], zm),
      n: new THREE.Vector3((mp[0] - circle.center[0]) / circle.radius, (mp[1] - circle.center[1]) / circle.radius, 0),
    });
    return faces;
  }
  for (let i = 0; i < m; i++) {
    if (shape.splineEdges && [(i - 1 + m) % m, i, (i + 1) % m].some((k) => shape.splineEdges!.includes(k))) continue;
    const { p, n } = edgeFace(loop, i);
    faces.push({ key: i, p: new THREE.Vector3(p[0], p[1], zm), n: new THREE.Vector3(n[0], n[1], 0) });
  }
  return faces;
}

/** 형상의 좌표 → 모델 좌표 */
const placed = (faces: Face[], fr: Frame | undefined): Face[] =>
  fr ? faces.map((f) => ({ key: f.key, p: new THREE.Vector3(...toWorld(fr, [f.p.x, f.p.y], f.p.z)), n: new THREE.Vector3(...dirToWorld(fr, [f.n.x, f.n.y])).addScaledVector(new THREE.Vector3(...fr.w), f.n.z) })) : faces;

/** 면을 s만큼 민 결과. 마주 보는 면을 지나치면 반대편으로 뒤집힌다. 두께가 0이 되거나 형상이 깨지면 null */
export function applyGrip(orig: ExtrusionShape, key: FaceKey, s: number): GripEdit | null {
  if (key === 'top' || key === 'bottom') {
    const top = key === 'top';
    const fixed = top ? orig.baseZ : orig.baseZ + orig.height;
    const h = roundTo(orig.height + s, 0); // 음수 = 고정된 면을 지나침
    const height = Math.abs(h);
    if (height < 0.01) return null;
    const above = top === h > 0; // 잡은 면이 고정된 면보다 위인가
    const baseZ = above ? fixed : top ? fixed - height : orig.baseZ - s;
    return { shape: { ...orig, height, baseZ }, baseDelta: baseZ - orig.baseZ, key: above ? 'top' : 'bottom' };
  }
  if (key === 'radius') {
    const c = circleInfo(orig.loop);
    const loop = c && scaleCircle(orig.loop, roundTo(c.radius + s, 0));
    return loop ? { shape: { ...orig, loop }, baseDelta: 0, key } : null;
  }
  const loop = pushLoopEdge(orig.loop, key, s);
  return loop ? { shape: { ...orig, loop }, baseDelta: 0, key } : null;
}

/** s만큼 밀 수 없을 때, 같은 쪽으로 어디까지 되는가 (mm). 바로 그 자리에서만 두께가 0이고 더 밀면 되면 null */
export function gripReach(s: number, ok: (s: number) => boolean): number | null {
  if (ok(s + Math.sign(s))) return null;
  let [lo, hi] = [0, Math.abs(s)];
  for (let i = 0; i < 24 && hi - lo > 0.5; i++) {
    const m = (lo + hi) / 2;
    if (ok(Math.sign(s) * m)) lo = m;
    else hi = m;
  }
  return Math.floor(lo);
}

const TITLE: Record<'top' | 'bottom' | 'radius' | 'side', TermKey> = {
  top: 'grip.top',
  bottom: 'grip.bottom',
  radius: 'grip.radius',
  side: 'grip.side',
};

export interface GripHost {
  readonly vp: Viewport;
  /** 드래그 중 미리보기 (null이면 모델대로) */
  preview(id: GlobalId, edit: GripEdit | null): void;
  /** 놓을 때 1회 */
  commit(id: GlobalId, edit: GripEdit): void;
  /** 클릭만 했을 때: 거리 입력 */
  askDistance(id: GlobalId, key: FaceKey, at: { x: number; y: number }): void;
  /** 그립 위 두 번째 클릭 = 더블클릭 (스케치 편집) */
  doubleClick(id: GlobalId): void;
  /** 이 결과를 쓸 수 있는가 (구멍이 밖으로 나가는 것 등). 없으면 늘 됨 */
  valid?(id: GlobalId, edit: GripEdit): boolean;
  /** 형상이 깨지는 자리에서 놓아 취소됐을 때. reach = 그쪽으로 밀 수 있는 거리 (mm), null = 두께가 0 */
  rejected(reach: number | null): void;
  labels(specs: LabelSpec[]): void;
  /** 다른 요소 꼭짓점·원점 등 정렬 후보 (절대 좌표) */
  alignCandidates(exceptId: GlobalId): THREE.Vector3[];
  /** 나란하면 맞출 평면들 (참조 평면) */
  alignPlanes?(): { at: THREE.Vector3; n: THREE.Vector3 }[];
  snapIncrement(): number;
}

export interface GripTarget {
  readonly id: GlobalId;
  readonly shape: ExtrusionShape;
  /** 형상이 놓인 면의 좌표계. 없으면 모델 좌표 */
  readonly frame?: Frame;
}

export class Grips {
  private readonly layer: HTMLDivElement;
  private items: { el: HTMLDivElement; key: FaceKey }[] = [];
  private target: GripTarget | null = null;
  private drag: {
    id: GlobalId;
    key: FaceKey;
    orig: ExtrusionShape;
    P0: THREE.Vector3;
    n: THREE.Vector3;
    t0: number;
    s: number;
    moved: boolean;
    x: number;
    y: number;
    edit: GripEdit | null;
    /** 지금 자리에서는 형상이 깨진다 (두께 0, 자기 교차). 놓으면 취소. reach = 그쪽으로 밀 수 있는 거리 */
    bad: { readonly reach: number | null } | null;
  } | null = null;
  private lastDown = { t: 0, x: 0, y: 0 };

  /** @param testPrefix 그립 data-testid 앞부분 (요소 = 'grip', 단면 상자 = 'sbox') */
  constructor(
    private readonly host: GripHost,
    private readonly testPrefix = 'grip',
  ) {
    this.layer = document.createElement('div');
    this.layer.className = 'grips';
    host.vp.overlay.append(this.layer);
    host.vp.onRender(() => this.position());
  }

  get dragging(): boolean {
    return this.drag !== null;
  }

  /** 클릭이 그립에 닿기 전 캔버스 클릭 시각을 알려 둔다 (선택 직후 그립 위 두 번째 클릭 = 더블클릭) */
  noteCanvasDown(ev: PointerEvent): void {
    this.lastDown = { t: performance.now(), x: ev.clientX, y: ev.clientY };
  }

  /** 대상 요소 지정 (null이면 그립 없음) */
  show(target: GripTarget | null): void {
    if (this.drag) return;
    this.target = target;
    this.layer.replaceChildren();
    this.items = [];
    if (!target) return;
    for (const f of faceList(target.shape)) {
      const el = document.createElement('div');
      el.className = 'grip';
      el.dataset.testid = `${this.testPrefix}-${f.key}`;
      el.innerHTML = GRIP_SVG;
      el.title = `${t(TITLE[typeof f.key === 'number' ? 'side' : f.key])} · ${t('grip.clickToType')}`;
      el.addEventListener('pointerdown', (e) => this.start(e, f.key));
      el.addEventListener('wheel', (e) => this.host.vp.forwardWheel(e), { passive: false });
      this.layer.append(el);
      this.items.push({ el, key: f.key });
    }
    this.position(); // 다음 프레임까지 구석에 놓여 있지 않게
    this.host.vp.requestRender();
  }

  private faces(shape: ExtrusionShape): Face[] {
    return placed(faceList(shape), this.target?.frame);
  }

  private position(): void {
    if (!this.target || !this.items.length) return;
    const shape = this.drag?.edit?.shape ?? this.target.shape;
    const faces = new Map(this.faces(shape).map((f) => [f.key, f]));
    const { theta, phi } = this.host.vp.view;
    const vd = viewDirection(theta, phi);
    const k = 20 * this.host.vp.worldPerPixel();
    for (const g of this.items) {
      // 잡은 면이 반대편으로 넘어갔으면 두 그립의 자리도 바꾼다
      const d = this.drag;
      const held = d?.edit?.key ?? d?.key;
      const f = faces.get(!d || held === undefined ? g.key : g.key === d.key ? held : g.key === held ? d.key : g.key);
      if (!f) {
        g.el.style.display = 'none';
        continue;
      }
      const dot = f.n.dot(vd);
      const s0 = this.host.vp.toScreen(f.p.x, f.p.y, f.p.z);
      const s1 = this.host.vp.toScreen(f.p.x + f.n.x * k, f.p.y + f.n.y * k, f.p.z + f.n.z * k);
      const len = Math.hypot(s1.x - s0.x, s1.y - s0.y);
      // 면 법선이 시선과 거의 평행하면 끌 방향이 없으므로 숨김
      g.el.style.display = Math.abs(dot) > 0.985 || len < 4 ? 'none' : 'block';
      g.el.style.left = `${s0.x}px`;
      g.el.style.top = `${s0.y}px`;
      g.el.style.transform = `rotate(${Math.atan2(s1.y - s0.y, s1.x - s0.x)}rad)`;
      g.el.classList.toggle('back', dot < -0.02);
      g.el.style.zIndex = dot < -0.02 ? '1' : '2';
    }
  }

  /** 그립 축(P0 + s·n)과 마우스 광선의 최근접점 매개변수 */
  private axisParam(ev: PointerEvent, P0: THREE.Vector3, n: THREE.Vector3): number | null {
    const ray = this.host.vp.ray(ev);
    const w = P0.clone().sub(ray.origin);
    const b = n.dot(ray.direction);
    const d = n.dot(w);
    const e = ray.direction.dot(w);
    const den = 1 - b * b;
    if (Math.abs(den) < 1e-6) return null;
    return (b * e - d) / den;
  }

  private start(ev: PointerEvent, key: FaceKey): void {
    if (ev.button !== 0 || !this.target) return;
    ev.preventDefault();
    ev.stopPropagation();
    const now = performance.now();
    if (now - this.lastDown.t < 400 && Math.hypot(ev.clientX - this.lastDown.x, ev.clientY - this.lastDown.y) < 6) {
      this.lastDown.t = 0;
      this.host.doubleClick(this.target.id);
      return;
    }
    this.lastDown = { t: now, x: ev.clientX, y: ev.clientY };
    const f = this.faces(this.target.shape).find((x) => x.key === key);
    if (!f) return;
    const t0 = this.axisParam(ev, f.p, f.n);
    if (t0 === null) return;
    this.drag = { id: this.target.id, key, orig: this.target.shape, P0: f.p.clone(), n: f.n.clone(), t0, s: 0, moved: false, x: ev.clientX, y: ev.clientY, edit: null, bad: null };
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
  }

  private readonly onMove = (ev: PointerEvent) => {
    const d = this.drag;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 3) return;
      d.moved = true;
      document.body.classList.add('dragging');
    }
    const t = this.axisParam(ev, d.P0, d.n);
    if (t === null) return;
    const raw = t - d.t0;
    const aligned = this.align(raw);
    const s = aligned ?? roundTo(raw, this.host.snapIncrement());
    const tryAt = (s: number): GripEdit | null => {
      const r = applyGrip(d.orig, d.key, s);
      return r && (this.host.valid?.(d.id, r) ?? true) ? r : null;
    };
    const edit = tryAt(s);
    d.bad = !edit && s !== 0 ? { reach: gripReach(s, (x) => !!tryAt(x)) } : null;
    if (edit) {
      d.s = s;
      d.edit = edit;
      this.host.preview(d.id, edit);
    }
    this.label(aligned !== null);
  };

  private readonly onUp = (ev: PointerEvent) => {
    if (this.drag?.moved) this.onMove(ev); // 합쳐져 빠진 마지막 이동 반영
    this.stopListening();
    const d = this.drag;
    this.drag = null;
    this.host.labels([]);
    if (!d) return;
    if (!d.moved) {
      this.host.askDistance(d.id, d.key, this.host.vp.toScreen(d.P0.x, d.P0.y, d.P0.z));
      return;
    }
    if (d.bad) {
      this.host.preview(d.id, null);
      this.host.rejected(d.bad.reach);
    } else if (d.edit && d.s !== 0) this.host.commit(d.id, d.edit);
    else this.host.preview(d.id, null);
  };

  /** 드래그 취소 (Esc) */
  cancel(): boolean {
    const d = this.drag;
    if (!d) return false;
    this.stopListening();
    this.drag = null;
    this.host.labels([]);
    this.host.preview(d.id, null);
    return true;
  }

  private stopListening(): void {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    document.body.classList.remove('dragging');
  }

  /** 다른 요소 꼭짓점에 면을 정렬 (8px 안) */
  private align(raw: number): number | null {
    const d = this.drag!;
    const s0 = this.host.vp.toScreen(d.P0.x, d.P0.y, d.P0.z);
    const s1 = this.host.vp.toScreen(d.P0.x + d.n.x * 1000, d.P0.y + d.n.y * 1000, d.P0.z + d.n.z * 1000);
    const pxPerMm = Math.hypot(s1.x - s0.x, s1.y - s0.y) / 1000;
    if (pxPerMm <= 0) return null;
    let best: number | null = null;
    let bd = 8;
    const planes = (this.host.alignPlanes?.() ?? []).filter((p) => Math.abs(p.n.dot(d.n)) > 0.9999).map((p) => p.at);
    for (const C of [...planes, ...this.host.alignCandidates(d.id)]) {
      const sc = d.n.dot(C.clone().sub(d.P0));
      const dist = Math.abs(raw - sc) * pxPerMm;
      if (dist < bd) {
        bd = dist;
        best = roundTo(sc, 0);
      }
    }
    return best;
  }

  private label(aligned: boolean): void {
    const d = this.drag!;
    const shape = d.edit?.shape ?? d.orig;
    const key = d.edit?.key ?? d.key;
    const f = this.faces(shape).find((x) => x.key === key);
    const own = faceList(shape).find((x) => x.key === key);
    if (!f || !own) return;
    const sign = d.s > 0 ? '+' : d.s < 0 ? '−' : '±';
    const delta = `${sign}${fmtS(Math.abs(d.s))}`;
    let text: string;
    if (d.bad) text = d.bad.reach === null ? t('grip.label.zero') : tf('grip.label.broken', { d: fmtS(d.bad.reach) });
    else if (key === 'top') text = tf('grip.label.height', { h: fmtS(shape.height), d: delta });
    else if (key === 'bottom') text = tf('grip.label.base', { b: fmtS(shape.baseZ), h: fmtS(shape.height), d: delta });
    else if (key === 'radius') text = tf('grip.label.radius', { r: fmtS(circleInfo(shape.loop)?.radius ?? 0), d: delta });
    else {
      text = delta;
      const bu = bulgeOf(shape.loop[key]!);
      if (bu) text = tf('grip.label.radius', { r: fmtS(arcInfo(shape.loop[key]!, shape.loop[(key + 1) % shape.loop.length]!, bu).radius), d: delta });
      const a: LoopVertex = shape.loop[key]!;
      for (const g of faceList(shape)) {
        if (bu || typeof g.key !== 'number' || g.key === key || bulgeOf(shape.loop[g.key]!) || own.n.dot(g.n) >= -0.9999) continue;
        const q = shape.loop[g.key]!;
        text += ` · ${tf('grip.label.width', { w: fmtS(Math.abs(own.n.x * (q[0] - a[0]) + own.n.y * (q[1] - a[1]))) })}`;
        break;
      }
    }
    if (aligned && !d.bad) text += ` · ${t('grip.label.aligned')}`;
    const k = 34 * this.host.vp.worldPerPixel();
    this.host.labels([{ text, x: f.p.x + f.n.x * k, y: f.p.y + f.n.y * k, z: f.p.z + f.n.z * k, kind: 'grip' }]);
  }
}
