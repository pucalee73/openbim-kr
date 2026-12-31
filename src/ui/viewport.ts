// 3D 뷰포트: Z-up 직교 투영(투시 뷰를 열면 투시), 휠 줌(커서 중심) · 휠 드래그 팬 · Shift+휠 드래그 회전 · 휠 더블클릭 전체 보기.
// 화면 좌표 변환, 작업면 교차, 오버레이 층, 뷰 애니메이션을 다른 UI 부품(스케치·그립·뷰큐브)에 내준다.
import * as THREE from 'three';
import { halfTan, polar, UPRIGHT_MAX } from '../geometry/camera';
import type { Point3 } from '../model/types';
import { SunLight, type SunSetting } from './sunLight';
import { GridPlane, type GridPlace, type GridSettings } from './gridPlane';

export interface ViewState {
  target: THREE.Vector3;
  /** 방위각 (rad), X축 기준 */
  theta: number;
  /** 고도각 (rad), -π/2 … π/2 */
  phi: number;
  /** 화면 높이의 절반에 해당하는 모델 길이 (mm). 투시에서는 target이 있는 깊이에서 — 눈까지의 거리가 여기서 정해진다 */
  halfHeight: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** 화면의 사각형 (뷰포트 px) */
export interface ScreenRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

const CAMERA_DISTANCE = 500_000;
export const HOME_VIEW = { theta: -Math.PI / 4, phi: Math.atan(1 / Math.SQRT2) };

export const viewDirection = (theta: number, phi: number) =>
  new THREE.Vector3(Math.cos(phi) * Math.cos(theta), Math.cos(phi) * Math.sin(theta), Math.sin(phi));
const upVector = (theta: number, phi: number) =>
  new THREE.Vector3(-Math.sin(phi) * Math.cos(theta), -Math.sin(phi) * Math.sin(theta), Math.cos(phi));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const TAU = Math.PI * 2;
const WALK_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'];
/** 걷는 빠르기 (mm/초), 도는 빠르기 (rad/초) */
const WALK_SPEED = 2000;
const TURN_SPEED = 0.9;

export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private readonly light: SunLight;
  private readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1e6);
  private readonly persp = new THREE.PerspectiveCamera();
  /** 투시 렌즈. null이면 평행 투영 */
  private lens: { readonly lens: number; readonly upright: boolean } | null = null;
  /** 지금 화면의 halfHeight ÷ 눈까지의 거리 */
  private tan = 1;
  get camera(): THREE.OrthographicCamera | THREE.PerspectiveCamera {
    return this.lens ? this.persp : this.ortho;
  }
  readonly view: ViewState = {
    target: new THREE.Vector3(),
    theta: HOME_VIEW.theta,
    phi: HOME_VIEW.phi,
    halfHeight: 6000,
  };
  /** 라벨·그립·스냅 표시를 얹는 층 (마우스 이벤트는 자식이 직접 받음) */
  readonly overlay: HTMLDivElement;
  /** 화면을 그린 뒤 부르는 함수들 (오버레이 위치 갱신 등) */
  private readonly renderHooks = new Set<() => void>();
  /** 카메라가 바뀔 때 부르는 함수들 */
  private readonly cameraHooks = new Set<() => void>();
  /** 전체 보기 범위를 알려 주는 함수 (모델·스케치) */
  boundsProvider: () => THREE.Box3 = () => new THREE.Box3();
  /** 그림자를 만드는 것들의 범위. 없으면 boundsProvider */
  shadowBounds: (() => THREE.Box3) | null = null;
  private dirty = true;
  private pivot: THREE.Vector3 | null = null;
  private drag: { mode: 'pan' | 'orbit' | 'look'; x: number; y: number } | null = null;
  private lastMiddle = 0;
  private anim: { t0: number; dur: number; th0: number; ph0: number; dth: number; dph: number; then?: () => void; pivot: THREE.Vector3 | null } | null = null;
  private readonly raycaster = new THREE.Raycaster();

  constructor(private readonly host: HTMLElement) {
    // stencil: 단면 상자의 잘린 면 채움, localClipping: 요소 재질마다 자르기
    this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(window.devicePixelRatio);
    host.appendChild(this.renderer.domElement);
    this.overlay = document.createElement('div');
    this.overlay.className = 'overlay';
    host.appendChild(this.overlay);
    this.scene.background = new THREE.Color(0xffffff);
    // three.js는 한 프레임 번호에서 형상을 한 번만 올린다. 그림자를 만들며 올린 번호가 다음 화면을 그리기 시작할 때까지 그대로라,
    // 그사이 바뀐 면은 올리지 않고 지나쳐 면 없이 선만 남는다. 그릴 때마다 새 번호로 시작한다
    this.scene.onBeforeRender = () => void this.renderer.info.render.frame++;
    this.light = new SunLight(this.renderer, this.scene, () => (this.shadowBounds ?? this.boundsProvider)());
    this.setupScene();
    this.bindInput();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
    const loop = (now: number) => {
      requestAnimationFrame(loop);
      this.walkStep(now);
      if (this.anim) {
        const a = this.anim;
        const k = Math.min(1, (now - a.t0) / a.dur);
        this.turnTo(a.th0 + a.dth * ease(k), a.ph0 + a.dph * ease(k), a.pivot);
        if (k >= 1) this.anim = null;
        this.updateCamera();
        if (k >= 1) a.then?.();
      }
      if (!this.dirty) return;
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
      for (const f of this.renderHooks) f();
    };
    requestAnimationFrame(loop);
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }
  /** 화면 크기 (px). 크기가 바뀔 때만 잰다: 좌표를 옮길 때마다 재면 브라우저가 배치를 매번 다시 계산한다 */
  width = 0;
  height = 0;

  /** 지금 카메라로 그려 PNG(base64)로. 너비가 크면 줄인다 */
  snapshot(maxWidth = 1280): string {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const k = Math.min(1, maxWidth / src.width);
    const out = document.createElement('canvas');
    out.width = Math.round(src.width * k);
    out.height = Math.round(src.height * k);
    out.getContext('2d')!.drawImage(src, 0, 0, out.width, out.height);
    this.requestRender();
    return out.toDataURL('image/png').split(',')[1]!;
  }

  /** 카메라는 그대로 두고 화면의 사각형만 가운데로 kx·ky배 확대해 둔 동안 f를 부른다 */
  cropped<T>(rect: ScreenRect, kx: number, ky: number, f: () => T): T {
    const c = this.camera;
    const [was, inv] = [c.projectionMatrix.clone(), c.projectionMatrixInverse.clone()];
    const cx = (rect.x0 + rect.x1) / this.width - 1;
    const cy = 1 - (rect.y0 + rect.y1) / this.height;
    c.projectionMatrix.premultiply(new THREE.Matrix4().set(kx, 0, 0, -cx * kx, 0, ky, 0, -cy * ky, 0, 0, 1, 0, 0, 0, 0, 1));
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    try {
      return f();
    } finally {
      c.projectionMatrix.copy(was);
      c.projectionMatrixInverse.copy(inv);
    }
  }

  /** 지금 화면(rect를 주면 그 부분만 크게 다시 그려서)을 그림으로 */
  picture(rect?: ScreenRect): HTMLCanvasElement {
    const src = this.canvas;
    const ratio = src.width / Math.max(1, this.width);
    const out = document.createElement('canvas');
    const take = (w: number, h: number) => {
      this.renderer.render(this.scene, this.camera);
      out.width = Math.max(1, Math.round(w * ratio));
      out.height = Math.max(1, Math.round(h * ratio));
      out.getContext('2d')!.drawImage(src, (src.width - out.width) / 2, (src.height - out.height) / 2, out.width, out.height, 0, 0, out.width, out.height);
    };
    if (!rect) take(this.width, this.height);
    else {
      const [w, h] = [rect.x1 - rect.x0, rect.y1 - rect.y0];
      const k = Math.min(this.width / w, this.height / h);
      this.cropped(rect, k, k, () => take(w * k, h * k));
    }
    this.requestRender();
    return out;
  }

  /** 다른 장면을 지금 카메라로, 사각형 부분만 그려 픽셀(RGBA, 아래 줄부터)로 */
  drawPixels(scene: THREE.Scene, rect: ScreenRect, w: number, h: number): Uint8Array {
    const r = this.renderer;
    const target = new THREE.WebGLRenderTarget(w, h);
    const [color, alpha] = [r.getClearColor(new THREE.Color()), r.getClearAlpha()];
    const px = new Uint8Array(w * h * 4);
    try {
      r.setRenderTarget(target);
      r.setClearColor(0x000000, 0);
      r.clear();
      this.cropped(rect, this.width / (rect.x1 - rect.x0), this.height / (rect.y1 - rect.y0), () => r.render(scene, this.camera));
      r.readRenderTargetPixels(target, 0, 0, w, h, px);
    } finally {
      r.setRenderTarget(null);
      r.setClearColor(color, alpha);
      target.dispose();
    }
    return px;
  }

  requestRender(): void {
    this.light?.touch();
    this.dirty = true;
  }
  onRender(f: () => void): () => void {
    this.renderHooks.add(f);
    return () => this.renderHooks.delete(f);
  }
  onCamera(f: () => void): () => void {
    this.cameraHooks.add(f);
    return () => this.cameraHooks.delete(f);
  }

  /** 작업 기준면의 그리드 */
  private readonly grid = new GridPlane();

  setGrid(place: GridPlace, on: boolean, set: GridSettings): void {
    this.grid.setSettings(set);
    this.grid.setPlace(place);
    this.grid.group.visible = on;
    this.followGrid();
    this.requestRender();
  }
  private followGrid(): void {
    if (this.grid.group.visible) this.grid.follow(this.view, viewDirection(this.view.theta, this.view.phi), this.worldPerPixel());
  }
  /** 시험용: 그리드가 놓인 면과 보이는지 */
  get gridState() {
    return { visible: this.grid.group.visible, frame: this.grid.frame };
  }

  private readonly axisLines = new THREE.Group();

  /** 원점의 X·Y·Z축 (단면도·입면도에서는 도면 선과 헷갈려서 숨김) */
  setAxesVisible(on: boolean): void {
    if (this.axisLines.visible === on) return;
    this.axisLines.visible = on;
    this.requestRender();
  }

  get gridZ(): number {
    return this.grid.frame.o[2];
  }

  /** 고른 조명의 밝기: 재료의 색으로 볼 때와 회색으로 볼 때 */
  setColorLight(on: boolean): void {
    this.light.setColored(on);
  }
  /** 태양빛과 그림자. null이면 고른 조명 */
  setSun(sun: SunSetting | null): void {
    if (this.light.set(sun)) this.dirty = true;
  }
  /** 시험용: 조명의 상태 */
  get lightState() {
    return this.light.state;
  }

  private setupScene(): void {
    this.scene.add(this.grid.group);
    const axis = (to: THREE.Vector3, color: number) =>
      this.axisLines.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), to]), new THREE.LineBasicMaterial({ color })),
      );
    this.scene.add(this.axisLines);
    axis(new THREE.Vector3(3000, 0, 0), 0xe03131);
    axis(new THREE.Vector3(0, 3000, 0), 0x2f9e44);
    axis(new THREE.Vector3(0, 0, 3000), 0x1c7ed6);
  }

  updateCamera(): void {
    const { target, theta, phi, halfHeight } = this.view;
    const aspect = this.width / Math.max(1, this.height);
    if (this.lens) this.updatePerspective(aspect);
    else {
      const c = this.ortho;
      c.left = -halfHeight * aspect;
      c.right = halfHeight * aspect;
      c.top = halfHeight;
      c.bottom = -halfHeight;
      c.position.copy(target).addScaledVector(viewDirection(theta, phi), CAMERA_DISTANCE);
      c.up.copy(upVector(theta, phi));
      c.lookAt(target);
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
    }
    this.followGrid();
    this.dirty = true; // 그림자는 카메라만 움직였다고 다시 만들지 않는다
    for (const f of this.cameraHooks) f();
  }

  // ── 투시 ──
  get isPerspective(): boolean {
    return !!this.lens;
  }

  /** 렌즈 바꾸기 (null = 평행 투영). 투시끼리는 눈의 자리를, 평행 ↔ 투시는 target 자리의 크기를 지킨다 */
  setLens(next: { readonly lens: number; readonly upright: boolean } | null): void {
    if (this.lens?.lens === next?.lens && this.lens?.upright === next?.upright) return;
    const dist = this.lens ? this.eyeDistance : 0;
    this.lens = next;
    this.tan = next ? halfTan(next.lens, this.width / Math.max(1, this.height)) : 1;
    if (dist && next) this.view.halfHeight = dist * this.tan;
    this.updateCamera();
  }

  private get eyeDistance(): number {
    return this.view.halfHeight / this.tan;
  }

  /** 눈의 자리와 볼 곳. 평행 투영이면 그 렌즈로 볼 때 target의 크기가 같아지는 자리 */
  eyeTarget(lens?: number): { eye: Point3; target: Point3 } {
    const { target, theta, phi, halfHeight } = this.view;
    const dist = lens ? halfHeight / halfTan(lens, this.width / Math.max(1, this.height)) : this.eyeDistance;
    const eye = target.clone().addScaledVector(viewDirection(theta, phi), dist);
    return { eye: eye.toArray() as unknown as Point3, target: target.toArray() as unknown as Point3 };
  }

  /** 투시: 눈과 볼 곳을 정한다 */
  setEye(eye: Point3, target: Point3): void {
    const { theta, phi, dist } = polar(eye, target);
    this.anim = null;
    this.view.target.set(...target);
    this.view.theta = theta;
    this.view.phi = phi;
    this.view.halfHeight = dist * this.tan;
    this.updateCamera();
  }

  private seen: { at: number; box: THREE.Box3 } | null = null;
  private updatePerspective(aspect: number): void {
    const { target, theta, phi } = this.view;
    const c = this.persp;
    const back = viewDirection(theta, phi);
    c.position.copy(target).addScaledVector(back, this.eyeDistance);
    const upright = this.lens!.upright && Math.abs(phi) <= UPRIGHT_MAX;
    // 수직선 세우기: 카메라는 수평으로 두고 그림만 위아래로 민다 (건축 사진의 시프트 렌즈)
    c.up.copy(upright ? new THREE.Vector3(0, 0, 1) : upVector(theta, phi));
    c.lookAt(c.position.clone().sub(upright ? viewDirection(theta, 0) : back));
    // 가까운 면은 건물 밖이면 멀리 (깊이 계산의 정밀도), 안이면 5 cm
    const now = performance.now();
    if (!this.seen || now - this.seen.at > 400) this.seen = { at: now, box: this.boundsProvider().clone() };
    const gap = this.seen.box.isEmpty() ? 0 : this.seen.box.distanceToPoint(c.position);
    const near = clamp(gap * 0.5, 50, 20_000);
    const shift = upright ? -Math.tan(phi) : 0;
    c.near = near;
    c.far = 1e6;
    c.projectionMatrix.makePerspective(-near * this.tan * aspect, near * this.tan * aspect, near * (shift + this.tan), near * (shift - this.tan), near, c.far);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
  }

  /** 눈을 그대로 두고 고개를 돌린다 */
  private look(dTheta: number, dPhi: number): void {
    const dist = this.eyeDistance;
    const eye = this.view.target.clone().addScaledVector(viewDirection(this.view.theta, this.view.phi), dist);
    this.view.theta += dTheta;
    this.view.phi = clamp(this.view.phi + dPhi, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    this.view.target.copy(eye).addScaledVector(viewDirection(this.view.theta, this.view.phi), -dist);
    this.updateCamera();
  }

  /** 휠: 화각은 두고 마우스가 가리키는 쪽으로 다가가거나 물러난다. 볼 곳에 다 오면 볼 곳도 함께 밀려간다 */
  private dolly(e: { clientX: number; clientY: number }, delta: number): void {
    const dist = this.eyeDistance;
    const step = dist * (1 - Math.exp(delta * 0.0015));
    const move = Math.sign(step) * Math.max(Math.abs(step), Math.abs(delta) * 1.5);
    const { origin, direction } = this.ray(e);
    const eye = (this.lens ? this.persp.position.clone() : origin).addScaledVector(direction, move);
    const next = clamp(dist - move, Math.min(dist, 1500), 1e6);
    this.view.target.copy(eye).addScaledVector(viewDirection(this.view.theta, this.view.phi), -next);
    this.view.halfHeight = next * this.tan;
    this.updateCamera();
  }

  private readonly walking = new Set<string>();
  private walkTime = 0;
  /** 걷기 키를 누름·뗌. 쓰는 키면 true. ↑↓ 앞뒤, ←→ 돌기(Shift면 옆걸음), PageUp·PageDown 위아래 */
  walkKey(key: string, down: boolean, shift = false): boolean {
    if (!WALK_KEYS.includes(key)) return false;
    if (!down) this.walking.delete(key), this.walking.delete(`${key}+`);
    else if (this.lens && !this.walking.has(key) && !this.walking.has(`${key}+`)) {
      this.anim = null;
      this.walking.add(shift ? `${key}+` : key);
      this.walk(0.06); // 톡 누르면 한 걸음의 일부
    }
    return !!this.lens;
  }
  stopWalking(): void {
    this.walking.clear();
  }
  private walkStep(now: number): void {
    const dt = Math.min(0.1, (now - this.walkTime) / 1000);
    this.walkTime = now;
    if (this.walking.size && this.lens) this.walk(dt);
  }
  private walk(dt: number): void {
    const on = (k: string) => (this.walking.has(k) ? 1 : 0);
    const turn = on('ArrowLeft') - on('ArrowRight');
    if (turn) this.look(turn * dt * TURN_SPEED, 0);
    const { theta } = this.view;
    const m = WALK_SPEED * dt;
    const f = (on('ArrowUp') + on('ArrowUp+') - on('ArrowDown') - on('ArrowDown+')) * m;
    const s = (on('ArrowRight+') - on('ArrowLeft+')) * m;
    const z = (on('PageUp') + on('PageUp+') - on('PageDown') - on('PageDown+')) * m * 0.5;
    if (!f && !s && !z) return;
    this.view.target.add(new THREE.Vector3(-Math.cos(theta) * f - Math.sin(theta) * s, -Math.sin(theta) * f + Math.cos(theta) * s, z));
    this.updateCamera();
  }

  private resize(): void {
    this.width = this.host.clientWidth;
    this.height = this.host.clientHeight;
    if (this.lens) {
      // 창 크기가 바뀌어도 눈은 그 자리에
      const dist = this.eyeDistance;
      this.tan = halfTan(this.lens.lens, this.width / Math.max(1, this.height));
      this.view.halfHeight = dist * this.tan;
    }
    this.renderer.setSize(this.width, this.height);
    this.updateCamera();
  }

  /** 화면 1픽셀에 해당하는 모델 길이 (mm). 투시에서는 target이 있는 깊이에서 */
  worldPerPixel(): number {
    return (2 * this.view.halfHeight) / Math.max(1, this.height);
  }

  axes() {
    return {
      right: new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0),
      up: new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1),
    };
  }

  /** 모델 좌표 → 뷰포트 픽셀 */
  toScreen(x: number, y: number, z = 0): ScreenPoint {
    const v = new THREE.Vector3(x, y, z);
    // 투시에서 눈 뒤의 점은 화면 밖 멀리
    if (this.lens && v.clone().applyMatrix4(this.persp.matrixWorldInverse).z > -1) return { x: -1e6, y: -1e6 };
    v.project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  /** 이벤트 위치 → 뷰포트 픽셀 */
  local(ev: { clientX: number; clientY: number }): ScreenPoint {
    const r = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  ray(ev: { clientX: number; clientY: number }): THREE.Ray {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.clone();
  }

  /** 평면도: 화면 돌리기 막기 */
  lockRotation = false;

  /** 단면 상자: 이 상자 밖의 교점은 무시한다 (잘려 안 보이는 부분을 클릭하지 않게) */
  clipBox: THREE.Box3 | null = null;
  /** 지금 걸린 자르기 평면들 (단면 상자, 평면도 뷰 범위, 단면도) */
  clipPlanes: readonly THREE.Plane[] | null = null;

  /** 잘리지 않고 보이는 자리인가 */
  unclipped(p: THREE.Vector3, tol = 0.5): boolean {
    return !this.clipPlanes || this.clipPlanes.every((pl) => pl.distanceToPoint(p) >= -tol);
  }

  /**
   * 광선이 처음 맞히는 것. 구멍만 있는 개구부는 empty를 준 때(고르기)만 맞히고, 그 안에 다른 것이 있으면 그것이 먼저다
   */
  intersect(ev: { clientX: number; clientY: number }, objects: THREE.Object3D[], empty = false): THREE.Intersection | undefined {
    this.raycaster.ray.copy(this.ray(ev));
    const holes = empty ? objects.filter((o) => o.userData.empty) : [];
    const first = this.firstHit(objects.filter((o) => !o.userData.empty), !!this.clipPlanes);
    const hole = holes.length ? this.firstHit(holes, !!this.clipPlanes) : undefined;
    if (!hole || !first || first.distance > hole.distance) {
      if (!hole || !first) return hole ?? first;
      const out = this.firstHit([hole.object], true, hole.distance + 0.5); // 개구부를 빠져나가는 자리
      return first.distance < (out?.distance ?? hole.distance) - 1 ? first : hole;
    }
    return first;
  }

  private firstHit(objects: THREE.Object3D[], both: boolean, after = 0): THREE.Intersection | undefined {
    if (!both) return this.raycaster.intersectObjects(objects, false)[0];
    // 단면 상자: 잘린 면(캡)을 클릭하면 광선이 상자 안에서 처음 만나는 면은 그 솔리드의 뒷면이다 — 뒷면도 맞힌다
    const sides = new Map<THREE.Material, THREE.Side>();
    for (const o of objects) {
      const own = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const m of Array.isArray(own) ? own : own ? [own] : []) {
        if (sides.has(m)) continue; // 요소들은 재질을 함께 쓴다
        sides.set(m, m.side);
        m.side = THREE.DoubleSide;
      }
    }
    try {
      return this.raycaster.intersectObjects(objects, false).find((h) => h.distance > after && (!this.clipPlanes || this.unclipped(h.point)));
    } finally {
      for (const [m, side] of sides) m.side = side;
    }
  }

  /** 높이 z인 수평 작업면과 마우스 광선의 교점. 작업면이 화면과 거의 평행하면 null */
  planePoint(ev: { clientX: number; clientY: number }, z: number): THREE.Vector3 | null {
    const ray = this.ray(ev);
    if (Math.abs(ray.direction.z) < 0.02) return null;
    const p = new THREE.Vector3();
    return ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), p) ? p : null;
  }

  /** 시점 이동 (뷰큐브). 방위각은 가까운 쪽으로 돈다 */
  animateTo(theta: number, phi: number, then?: () => void, pivot: THREE.Vector3 | null = null): void {
    let dth = theta - this.view.theta;
    dth = ((((dth % TAU) + TAU + Math.PI) % TAU) - Math.PI);
    this.anim = { t0: performance.now(), dur: 380, th0: this.view.theta, ph0: this.view.phi, dth, dph: phi - this.view.phi, then, pivot };
  }

  /** 돌리는 중심: 보이는 물체들의 중심. 앱이 정한다. null이면 화면 가운데(target) */
  pivotProvider: () => THREE.Vector3 | null = () => null;

  /** 돌리기를 시작할 때 한 번 정하는 중심. 투시 뷰는 눈의 자리가 중요해서 보던 곳(target)을 중심으로 돈다 */
  turnPivot(): THREE.Vector3 | null {
    return this.lens ? null : this.pivotProvider();
  }

  /** 보는 방향을 바꾸되 pivot이 화면의 같은 자리에 머물게 한다 */
  turnTo(theta: number, phi: number, pivot: THREE.Vector3 | null = null): void {
    const axes = (): [THREE.Vector3, THREE.Vector3, THREE.Vector3] => {
      const back = viewDirection(this.view.theta, this.view.phi);
      const up = upVector(this.view.theta, this.view.phi);
      return [new THREE.Vector3().crossVectors(up, back), up, back];
    };
    const off = pivot && this.view.target.clone().sub(pivot);
    const was = off && axes().map((a) => a.dot(off));
    this.view.theta = theta;
    this.view.phi = phi;
    if (pivot && was) {
      this.view.target.copy(pivot);
      axes().forEach((a, i) => this.view.target.addScaledVector(a, was[i]!));
    }
  }

  stopAnimation(): void {
    this.anim = null;
  }

  /** 전체 보기: boundsProvider의 범위(only가 있으면 그것)가 화면에 들어오게 */
  fit(only?: THREE.Box3): void {
    this.anim = null;
    const box = (only ?? this.boundsProvider()).clone();
    if (box.isEmpty()) box.set(new THREE.Vector3(-5000, -5000, 0), new THREE.Vector3(5000, 5000, 3000));
    const c = box.getCenter(new THREE.Vector3());
    if (only && !this.lens) {
      // 평행 투영에서는 화면 안에서만 옮긴다 (단면도의 깊이는 그대로)
      const back = viewDirection(this.view.theta, this.view.phi);
      c.addScaledVector(back, this.view.target.clone().sub(c).dot(back));
    }
    this.view.target.copy(c);
    this.updateCamera();
    const { right, up } = this.axes();
    if (this.lens) return this.fitPerspective(box, c);
    let mr = 0;
    let mu = 0;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
      mr = Math.max(mr, Math.abs(p.dot(right)));
      mu = Math.max(mu, Math.abs(p.dot(up)));
    }
    const aspect = this.width / Math.max(1, this.height);
    this.view.halfHeight = Math.max(mu, mr / aspect, 50) * 1.2;
    this.updateCamera();
  }

  /** 투시의 전체 보기: 보는 방향은 두고, 범위의 여덟 꼭짓점이 다 들어올 만큼 물러난다 */
  private fitPerspective(box: THREE.Box3, c: THREE.Vector3): void {
    const back = viewDirection(this.view.theta, this.view.phi);
    const up = upVector(this.view.theta, this.view.phi);
    const right = new THREE.Vector3().crossVectors(up, back);
    const aspect = this.width / Math.max(1, this.height);
    let dist = 100;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
      dist = Math.max(dist, p.dot(back) + Math.max(Math.abs(p.dot(up)) / this.tan, Math.abs(p.dot(right)) / (this.tan * aspect)) * 1.12);
    }
    this.view.halfHeight = dist * this.tan;
    this.updateCamera();
  }

  /** 휠 이벤트를 캔버스로 넘긴다 (그립 위에서 휠을 굴려도 줌되게) */
  forwardWheel(e: WheelEvent): void {
    e.preventDefault();
    this.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: e.deltaY, deltaMode: e.deltaMode, clientX: e.clientX, clientY: e.clientY, cancelable: true }));
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    el.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());
    el.addEventListener('auxclick', (e) => e.preventDefault());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      const now = performance.now();
      if (now - this.lastMiddle < 320) {
        this.lastMiddle = 0;
        this.fit();
        return;
      }
      this.lastMiddle = now;
      this.anim = null;
      // 평면도에서는 돌리지 않는다 (팬만)
      this.drag = { mode: this.lens && (e.ctrlKey || e.metaKey) ? 'look' : e.shiftKey && !this.lockRotation ? 'orbit' : 'pan', x: e.clientX, y: e.clientY };
      this.pivot = this.drag.mode === 'orbit' ? this.turnPivot() : null;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      if (this.drag.mode === 'look') return this.look(-dx * 0.003, dy * 0.003);
      if (this.drag.mode === 'pan') {
        const s = this.worldPerPixel();
        const { right, up } = this.axes();
        this.view.target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
      } else {
        this.turnTo(this.view.theta - dx * 0.008, clamp(this.view.phi + dy * 0.008, -Math.PI / 2, Math.PI / 2), this.pivot);
      }
      this.updateCamera();
    });
    el.addEventListener('pointerup', (e) => {
      if (e.button === 1) this.drag = null;
    });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.anim = null;
        if (this.lens) return this.dolly(e, clamp(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY, -200, 200));
        const rect = el.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
        const aspect = rect.width / Math.max(1, rect.height);
        const { right, up } = this.axes();
        const before = { x: nx * this.view.halfHeight * aspect, y: ny * this.view.halfHeight };
        const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        this.view.halfHeight = clamp(this.view.halfHeight * Math.exp(clamp(delta, -200, 200) * 0.0015), 0.5, 2e6);
        const after = { x: nx * this.view.halfHeight * aspect, y: ny * this.view.halfHeight };
        this.view.target.addScaledVector(right, before.x - after.x).addScaledVector(up, before.y - after.y);
        this.updateCamera();
      },
      { passive: false },
    );
  }

  /** 지금 패닝·회전 중인가 */
  get navigating(): boolean {
    return this.drag !== null;
  }
}
