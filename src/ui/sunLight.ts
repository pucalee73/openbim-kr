// 화면의 조명: 고른 조명(명암만 살짝), 태양빛(해의 방향에 따른 명암), 그림자. 그리기에만 쓰고 모델은 바꾸지 않는다.
// 그림자 지도는 화면에 보이는 자리에만 맞춘다: 가까이 볼수록 그림자의 가장자리가 또렷해진다.
import * as THREE from 'three';

export interface SunSetting {
  /** 해가 있는 쪽 (단위 벡터) */
  readonly dir: readonly [number, number, number];
  readonly shadow: boolean;
  /** 그림자가 떨어지는 땅의 높이. 'auto' = 보이는 것 가운데 가장 낮은 자리, null이면 땅을 그리지 않는다 */
  readonly ground: number | 'auto' | null;
}

const MAP = 4096;
type Range = [number, number, number, number];

/** 볼록 다각형을 clip 공간의 평면(a·p + d·w ≥ 0)으로 자른다 */
function clipPoly(poly: THREE.Vector4[], f: (v: THREE.Vector4) => number): THREE.Vector4[] {
  const out: THREE.Vector4[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    const [a, b] = [f(p), f(q)];
    if (a >= 0) out.push(p);
    if (a >= 0 !== b >= 0) out.push(p.clone().lerp(q, a / (a - b)));
  });
  return out;
}
const FACES = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]] as const;
const corners = (b: THREE.Box3): THREE.Vector3[] => Array.from({ length: 8 }, (_, i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));

/** 상자에서 카메라에 보이는 부분의 꼭짓점들 */
export function visiblePart(box: THREE.Box3, camera: THREE.Camera): THREE.Vector3[] {
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const back = m.clone().invert();
  const at = corners(box).map((c) => new THREE.Vector4(c.x, c.y, c.z, 1).applyMatrix4(m));
  const sides: ((v: THREE.Vector4) => number)[] = [(v) => v.w + v.x, (v) => v.w - v.x, (v) => v.w + v.y, (v) => v.w - v.y, (v) => v.w + v.z];
  const out = FACES.flatMap((f) => sides.reduce((poly, s) => (poly.length ? clipPoly(poly, s) : poly), f.map((i) => at[i]!)))
    .map((v) => v.applyMatrix4(back))
    .map((v) => new THREE.Vector3(v.x / v.w, v.y / v.w, v.z / v.w));
  // 투시에서 눈이 상자 안에 있으면 눈도
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  if (box.containsPoint(eye)) out.push(eye);
  return out;
}

export class SunLight {
  private readonly ambient = new THREE.AmbientLight(0xffffff);
  private readonly key = new THREE.DirectionalLight(0xffffff);
  private readonly fill = new THREE.DirectionalLight(0xffffff);
  private readonly sky = new THREE.HemisphereLight(0xe8f1ff, 0xd8d0c4, 0);
  private readonly ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.3, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 3, depthWrite: false }));
  private colored = false;
  private sun: SunSetting | null = null;
  private box: THREE.Box3 | null = null;
  private range: Range | null = null;
  private stale = true;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly bounds: () => THREE.Box3) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    const size = Math.min(MAP, renderer.capabilities.maxTextureSize);
    this.key.shadow.mapSize.set(size, size);
    this.sky.position.set(0, 0, 1);
    this.ground.receiveShadow = true;
    this.ground.visible = false;
    this.ground.name = 'ground';
    scene.add(this.ambient, this.key, this.key.target, this.fill, this.sky, this.ground);
    this.apply();
    const before = scene.onBeforeRender;
    scene.onBeforeRender = (...a) => {
      before.apply(scene, a);
      this.fit(a[2] as THREE.Camera);
    };
  }

  setColored(on: boolean): void {
    this.colored = on;
    this.apply();
  }

  set(sun: SunSetting | null): boolean {
    if (JSON.stringify(sun) === JSON.stringify(this.sun)) return false;
    this.sun = sun;
    this.range = null;
    this.apply();
    return true;
  }

  /** 모델이나 보이는 것이 바뀌었다: 그림자를 다시 만든다 */
  touch(): void {
    this.stale = true;
  }

  /** 시험용 */
  get state() {
    return { sun: this.sun, range: this.range, shadow: this.key.castShadow, ground: this.ground.visible, groundZ: this.ground.position.z };
  }

  private apply(): void {
    const { sun, ambient, key, fill, sky } = this;
    key.castShadow = !!sun?.shadow && sun.dir[2] > 0.005;
    this.ground.visible = key.castShadow && sun!.ground !== null;
    if (!sun) {
      // 색으로 볼 때는 흰 벽이 희게 보이도록 밝고 고르게
      [ambient.intensity, key.intensity, fill.intensity, sky.intensity] = this.colored ? [2.05, 1.05, 0.55, 0] : [1.5, 1.7, 0.55, 0];
      key.color.set(0xffffff);
      key.target.position.set(0, 0, 0);
      key.position.set(0.45, -0.7, 1);
      fill.position.set(-0.6, 0.5, 0.3);
    } else {
      // 해가 낮으면 빛이 약해지고, 지면 하늘빛만 남는다
      const k = Math.max(0, Math.min(1, sun.dir[2] / 0.1));
      [ambient.intensity, key.intensity, fill.intensity, sky.intensity] = [0.75 + 0.2 * k, 2.1 * k, 0.22, 0.75];
      key.color.set(0xfff3e0);
      key.target.position.set(0, 0, 0);
      key.position.set(...sun.dir);
      fill.position.set(-sun.dir[0], -sun.dir[1], 0.2);
    }
    this.stale = true;
  }

  /** 그림자를 만들 것이 화면에 없다. 바뀐 것이 있으면 옛 그림자가 남지 않게 제자리에서 다시 만든다 */
  private empty(): void {
    if (!this.stale) return;
    this.stale = false;
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** 그리기 직전: 그림자 지도를 보이는 자리에 맞춘다. 조금 움직인 것으로는 다시 만들지 않는다 */
  private fit(camera: THREE.Camera): void {
    const { sun, key } = this;
    if (!key.castShadow || !sun) return;
    if (this.stale || !this.box) this.box = this.bounds().clone();
    const box = this.box;
    if (box.isEmpty()) return this.empty();
    const dir = new THREE.Vector3(...sun.dir);
    // 땅에 떨어진 그림자까지 넣은 범위
    const all = box.clone();
    if (sun.ground !== null) {
      const g = sun.ground === 'auto' ? box.min.z : sun.ground;
      for (const c of corners(box)) if (c.z > g) all.expandByPoint(c.clone().addScaledVector(dir, -Math.min((c.z - g) / dir.z, 20 * (c.z - g))).setZ(g));
      const size = all.getSize(new THREE.Vector3());
      const mid = all.getCenter(new THREE.Vector3());
      this.ground.scale.set(size.x + 2000, size.y + 2000, 1);
      this.ground.position.set(mid.x, mid.y, g);
      this.ground.updateMatrixWorld();
    }
    const up = Math.abs(dir.z) > 0.999 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    const x = new THREE.Vector3().crossVectors(up, dir).normalize();
    const y = new THREE.Vector3().crossVectors(dir, x);
    const flat = (ps: readonly THREE.Vector3[]): Range => {
      const [u, v] = [ps.map((p) => p.dot(x)), ps.map((p) => p.dot(y))];
      return [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)];
    };
    const seen = visiblePart(all, camera);
    if (!seen.length) return this.empty();
    const [a, b] = [flat(seen), flat(corners(box))];
    const need: Range = [Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.min(a[3], b[3])];
    if (need[0] >= need[1] || need[2] >= need[3]) return this.empty();
    const r = this.range;
    const area = (q: Range) => (q[1] - q[0]) * (q[3] - q[2]);
    const keep = !this.stale && r && need[0] >= r[0] - 1 && need[1] <= r[1] + 1 && need[2] >= r[2] - 1 && need[3] <= r[3] + 1 && area(r) < area(need) * 4;
    if (keep) return;
    const pad = Math.max(need[1] - need[0], need[3] - need[2]) * 0.12 + 50;
    const next: Range = [need[0] - pad, need[1] + pad, need[2] - pad, need[3] + pad];
    this.range = next;
    this.stale = false;
    const depths = [...corners(box), ...corners(all)].map((p) => p.dot(dir));
    const [near, far] = [Math.min(...depths), Math.max(...depths)];
    const mid = new THREE.Vector3().addScaledVector(x, (next[0] + next[1]) / 2).addScaledVector(y, (next[2] + next[3]) / 2).addScaledVector(dir, near);
    const c = key.shadow.camera;
    c.up.copy(up);
    [c.left, c.right, c.top, c.bottom] = [-(next[1] - next[0]) / 2, (next[1] - next[0]) / 2, (next[3] - next[2]) / 2, -(next[3] - next[2]) / 2];
    c.near = 100;
    c.far = far - near + 1200;
    c.updateProjectionMatrix();
    key.target.position.copy(mid);
    key.position.copy(mid).addScaledVector(dir, far - near + 1000);
    key.target.updateMatrixWorld();
    key.updateMatrixWorld();
    // 그림자 지도의 한 칸 (mm)만큼 띄워 얼룩을 막는다
    const texel = Math.max(next[1] - next[0], next[3] - next[2]) / key.shadow.mapSize.x;
    key.shadow.normalBias = texel * 1.2;
    key.shadow.bias = -(texel * 0.3 + 0.5) / (c.far - c.near);
    this.renderer.shadowMap.needsUpdate = true;
  }
}
