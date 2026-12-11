// 3D 뷰포트: Z-up 직교 투영, 휠 줌(커서 중심) · 휠 드래그 팬 · Shift+휠 드래그 회전.
// 작업 5(STEP 01 기능 이식)에서 뷰큐브·스케치·그립이 여기에 붙는다.
import * as THREE from 'three';

export interface ViewState {
  target: THREE.Vector3;
  /** 방위각 (rad), X축 기준 */
  theta: number;
  /** 고도각 (rad), -π/2 … π/2 */
  phi: number;
  /** 화면 높이의 절반에 해당하는 모델 길이 (mm) */
  halfHeight: number;
}

const CAMERA_DISTANCE = 500_000;

const direction = (theta: number, phi: number) =>
  new THREE.Vector3(Math.cos(phi) * Math.cos(theta), Math.cos(phi) * Math.sin(theta), Math.sin(phi));
const upVector = (theta: number, phi: number) =>
  new THREE.Vector3(-Math.sin(phi) * Math.cos(theta), -Math.sin(phi) * Math.sin(theta), Math.cos(phi));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1e6);
  readonly view: ViewState = {
    target: new THREE.Vector3(),
    theta: -Math.PI / 4,
    phi: Math.atan(1 / Math.SQRT2),
    halfHeight: 6000,
  };
  private dirty = true;
  private drag: { mode: 'pan' | 'orbit'; x: number; y: number } | null = null;

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    host.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color(0xffffff);
    this.setupScene();
    this.bindInput();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.dirty) return;
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    };
    requestAnimationFrame(loop);
  }

  requestRender(): void {
    this.dirty = true;
  }

  private setupScene(): void {
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7);
    sun.position.set(0.45, -0.7, 1);
    this.scene.add(sun);
    const grid = new THREE.GridHelper(100_000, 100, 0xd3d8dd, 0xebeef0);
    grid.rotation.x = Math.PI / 2;
    this.scene.add(grid);
    const axis = (to: THREE.Vector3, color: number) =>
      this.scene.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), to]), new THREE.LineBasicMaterial({ color })),
      );
    axis(new THREE.Vector3(3000, 0, 0), 0xe03131);
    axis(new THREE.Vector3(0, 3000, 0), 0x2f9e44);
    axis(new THREE.Vector3(0, 0, 3000), 0x1c7ed6);
  }

  updateCamera(): void {
    const { target, theta, phi, halfHeight } = this.view;
    const aspect = this.host.clientWidth / Math.max(1, this.host.clientHeight);
    this.camera.left = -halfHeight * aspect;
    this.camera.right = halfHeight * aspect;
    this.camera.top = halfHeight;
    this.camera.bottom = -halfHeight;
    this.camera.position.copy(target).addScaledVector(direction(theta, phi), CAMERA_DISTANCE);
    this.camera.up.copy(upVector(theta, phi));
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.requestRender();
  }

  private resize(): void {
    this.renderer.setSize(this.host.clientWidth, this.host.clientHeight);
    this.updateCamera();
  }

  private worldPerPixel(): number {
    return (2 * this.view.halfHeight) / Math.max(1, this.host.clientHeight);
  }

  private axes() {
    return {
      right: new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0),
      up: new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1),
    };
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    el.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      this.drag = { mode: e.shiftKey ? 'orbit' : 'pan', x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      if (this.drag.mode === 'pan') {
        const s = this.worldPerPixel();
        const { right, up } = this.axes();
        this.view.target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
      } else {
        this.view.theta -= dx * 0.008;
        this.view.phi = clamp(this.view.phi + dy * 0.008, -Math.PI / 2, Math.PI / 2);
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
}
