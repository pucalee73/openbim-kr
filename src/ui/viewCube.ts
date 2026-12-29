// 뷰큐브: 면·모서리·꼭짓점(26방향) 클릭으로 시점 이동, 드래그로 회전, 홈 버튼.
import * as THREE from 'three';
import { t, type TermKey } from '../i18n';
import { h, icon } from './dom';
import { clamp, HOME_VIEW, viewDirection, type Viewport } from './viewport';

const SIZE = 124;
const HOME_SVG =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 11l9-7 9 7"/><path d="M6 10v10h12V10"/></svg>';

const FACES: ReadonlyArray<readonly [TermKey, readonly number[], readonly number[]]> = [
  ['viewcube.top', [0, 0, 1], [0, 1, 0]],
  ['viewcube.bottom', [0, 0, -1], [0, -1, 0]],
  ['viewcube.front', [0, -1, 0], [0, 0, 1]],
  ['viewcube.back', [0, 1, 0], [0, 0, 1]],
  ['viewcube.right', [1, 0, 0], [0, 0, 1]],
  ['viewcube.left', [-1, 0, 0], [0, 0, 1]],
];

function faceTexture(label: string): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f3f5f7';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#3a434c';
  g.font = '600 66px "Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, 128, 134, 220);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class ViewCube {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-0.98, 0.98, 0.98, -0.98, 0.1, 10);
  private readonly faces: THREE.Mesh[] = [];
  private readonly highlight: THREE.Mesh;
  private readonly raycaster = new THREE.Raycaster();
  private drag: { x: number; y: number; moved: boolean; theta: number; phi: number; pivot: THREE.Vector3 | null } | null = null;

  /** 화면의 언어가 바뀜 */
  relabel(): void {
    FACES.forEach(([key], i) => {
      const m = this.faces[i]!.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.map = faceTexture(t(key));
    });
    this.renderer.render(this.scene, this.camera);
  }

  constructor(private readonly vp: Viewport, host: HTMLElement) {
    const wrap = h('div', { class: 'viewcube', 'data-testid': 'viewcube' });
    const home = h('button', { class: 'viewcube-home', title: t('viewcube.home'), 'data-testid': 'viewcube-home' }, icon(HOME_SVG));
    home.addEventListener('click', () => vp.animateTo(HOME_VIEW.theta, HOME_VIEW.phi, () => vp.fit()));
    wrap.append(home);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(SIZE, SIZE);
    wrap.append(this.renderer.domElement);
    host.append(wrap);

    for (const [key, n, u] of FACES) {
      const nn = new THREE.Vector3(...n);
      const uu = new THREE.Vector3(...u);
      const rr = new THREE.Vector3().crossVectors(uu, nn);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: faceTexture(t(key)) }));
      m.matrixAutoUpdate = false;
      m.matrix.makeBasis(rr, uu, nn).setPosition(nn.clone().multiplyScalar(0.5));
      this.scene.add(m);
      this.faces.push(m);
    }
    this.scene.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x8b949d })));
    this.highlight = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0x1f6fd1, transparent: true, opacity: 0.38, depthWrite: false }),
    );
    this.highlight.visible = false;
    this.scene.add(this.highlight);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.84, 64), new THREE.MeshBasicMaterial({ color: 0xc5ccd3, side: THREE.DoubleSide }));
    ring.position.z = -0.5;
    this.scene.add(ring);

    vp.onCamera(() => this.sync());
    vp.onRender(() => this.renderer.render(this.scene, this.camera));
    this.bind();
    this.sync();
  }

  private sync(): void {
    const { theta, phi } = this.vp.view;
    this.camera.position.copy(viewDirection(theta, phi)).multiplyScalar(4);
    this.camera.up.copy(this.vp.camera.up);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
  }

  /** 마우스 아래 영역: 각 축 -1/0/1 (면·모서리·꼭짓점) */
  private region(ev: PointerEvent): number[] | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const nd = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(nd, this.camera);
    const hit = this.raycaster.intersectObjects(this.faces)[0];
    if (!hit) return null;
    const p = hit.point;
    return [p.x, p.y, p.z].map((c) => (Math.abs(c) > 0.31 ? Math.sign(c) : 0));
  }

  private showHighlight(reg: number[] | null): void {
    this.highlight.visible = !!reg;
    if (reg) {
      this.highlight.scale.set(...(reg.map((c) => (c ? 0.2 : 0.62)) as [number, number, number]));
      this.highlight.position.set(...(reg.map((c) => c * 0.41) as [number, number, number]));
    }
    this.vp.requestRender();
  }

  private go(reg: number[]): void {
    const v = new THREE.Vector3(...reg).normalize();
    const phi = Math.asin(clamp(v.z, -1, 1));
    const theta = Math.abs(v.x) < 1e-9 && Math.abs(v.y) < 1e-9 ? -Math.PI / 2 : Math.atan2(v.y, v.x);
    this.vp.animateTo(theta, phi, undefined, this.vp.turnPivot());
  }

  private bind(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.drag = { x: e.clientX, y: e.clientY, moved: false, theta: this.vp.view.theta, phi: this.vp.view.phi, pivot: this.vp.turnPivot() };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (d) {
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) > 3) d.moved = true;
        if (d.moved) {
          this.vp.stopAnimation();
          this.vp.turnTo(d.theta - dx * 0.012, clamp(d.phi + dy * 0.012, -Math.PI / 2, Math.PI / 2), d.pivot);
          this.showHighlight(null);
          this.vp.updateCamera();
        }
        return;
      }
      this.showHighlight(this.region(e));
    });
    el.addEventListener('pointerup', (e) => {
      if (this.drag && !this.drag.moved) {
        const reg = this.region(e);
        if (reg) this.go(reg);
      }
      this.drag = null;
    });
    el.addEventListener('pointerleave', () => {
      if (!this.drag) this.showHighlight(null);
    });
  }
}
