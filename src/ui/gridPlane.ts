// 작업 기준면의 그리드 (결정사항 2026-12-29 (15)): 지금 그리는 면에 놓인다 — 레벨, 수직면, 경사면, 2D 뷰에서는 종이처럼 맨 뒤.
// 줄 열 칸마다 조금 진한 줄. 멀리서 줄이 뭉치면 가는 줄부터 숨긴다. 간격, 진하기, 켜고 끄기는 보는 설정이라 이 브라우저가 기억한다.
import * as THREE from 'three';
import { toLocal, toWorld, type Frame, type Vec3 } from '../geometry/workPlane';
import type { ViewState } from './viewport';

export interface GridSettings {
  /** 3D 뷰에서 보이기 */
  readonly on3d: boolean;
  /** 평면도·단면도·입면도에서 보이기 */
  readonly on2d: boolean;
  /** 줄 간격 (mm) */
  readonly spacing: number;
  /** 진하기 1~10 */
  readonly ink: number;
}
export const GRID_DEFAULT: GridSettings = { on3d: true, on2d: false, spacing: 1000, ink: 3 };
export const GRID_RANGE = { spacing: [1, 100_000], ink: [1, 10] } as const;
const MAJOR = 10;
/** 줄 사이가 화면에서 이보다 좁으면 숨긴다 (px) */
const TIGHT = 5;
const PAPER = new THREE.Color(0xffffff);
const INK = new THREE.Color(0x46525e);

/** 저장해 둔 값에서 쓸 수 있는 것만 */
export function gridSettings(raw: unknown): GridSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<GridSettings>;
  const num = (v: unknown, [lo, hi]: readonly [number, number], d: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : d);
  return { on3d: typeof r.on3d === 'boolean' ? r.on3d : GRID_DEFAULT.on3d, on2d: typeof r.on2d === 'boolean' ? r.on2d : GRID_DEFAULT.on2d, spacing: num(r.spacing, GRID_RANGE.spacing, GRID_DEFAULT.spacing), ink: num(r.ink, GRID_RANGE.ink, GRID_DEFAULT.ink) };
}

/** 그리드가 놓일 자리 */
export interface GridPlace {
  readonly frame: Frame;
  /** front: 면 바로 앞(그리는 면), back: 바로 뒤(레벨 면. 바닥이 가린다), paper: 모델 맨 뒤 */
  readonly layer: 'front' | 'back' | 'paper';
}

export class GridPlane {
  readonly group = new THREE.Group();
  private readonly lines = [false, true].map(() => new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial())) as unknown as readonly [THREE.LineSegments, THREE.LineSegments];
  private built = 0;
  private place: GridPlace = { frame: { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1] }, layer: 'back' };
  private set: GridSettings = GRID_DEFAULT;

  constructor() {
    this.group.add(...this.lines);
    this.group.matrixAutoUpdate = false;
    for (const l of this.lines) l.frustumCulled = false;
    this.setSettings(GRID_DEFAULT);
  }

  get frame(): Frame {
    return this.place.frame;
  }

  setSettings(s: GridSettings): void {
    this.set = s;
    this.paint();
    if (this.built === s.spacing) return;
    this.built = s.spacing;
    const cells = Math.ceil(Math.max(5 * MAJOR, Math.min(500, 50_000 / s.spacing)) / MAJOR) * MAJOR;
    const half = cells * s.spacing;
    const pts: number[][] = [[], []];
    for (let i = -cells; i <= cells; i++) {
      const d = i * s.spacing;
      pts[i % MAJOR ? 0 : 1]!.push(d, -half, 0, d, half, 0, -half, d, 0, half, d, 0);
    }
    this.lines.forEach((l, i) => l.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts[i]!, 3)));
  }

  setPlace(p: GridPlace): void {
    this.place = p;
    this.paint();
  }

  /** 물체 위에 겹쳐 보이는 그리는 면은 비치는 선으로(회색 지붕에서도 진하게), 나머지는 흰 바탕의 연한 선으로 */
  private paint(): void {
    const { layer } = this.place;
    this.lines.forEach((l, i) => {
      const m = l.material as THREE.LineBasicMaterial;
      const k = Math.min(0.95, 0.045 * this.set.ink * (i ? 1.9 : 1));
      const front = layer === 'front';
      if (front) m.color.copy(INK);
      else m.color.copy(PAPER).lerp(INK, k);
      m.opacity = front ? Math.min(1, k * 1.5) : 1;
      if (m.transparent !== front) (m.transparent = front), (m.needsUpdate = true);
      m.depthTest = layer !== 'paper';
      m.depthWrite = layer === 'back';
      l.renderOrder = layer === 'paper' ? -10 : 0;
    });
  }

  /** 카메라에 맞춘다: 보는 자리로 옮기고, 면과 깜빡이지 않게 화면 1픽셀쯤 앞뒤로 뗀다. toEye = 보는 곳에서 눈 쪽 */
  follow(view: ViewState, toEye: THREE.Vector3, worldPerPixel: number): void {
    const { frame: f, layer } = this.place;
    const step = this.set.spacing * MAJOR;
    const [x, y] = toLocal(f, view.target.toArray() as unknown as Vec3).map((v) => Math.round(v / step) * step) as [number, number];
    const side = Math.sign(f.w[0] * toEye.x + f.w[1] * toEye.y + f.w[2] * toEye.z) || 1;
    const at = toWorld(f, [x, y], layer === 'paper' ? 0 : (layer === 'front' ? 1 : -1) * side * Math.max(0.5, worldPerPixel));
    const v3 = (p: Vec3) => new THREE.Vector3(...p);
    this.group.matrix.makeBasis(v3(f.u), v3(f.v), v3(f.w)).setPosition(v3(at));
    this.group.matrixWorldNeedsUpdate = true;
    this.lines[0].visible = this.set.spacing / worldPerPixel >= TIGHT;
    this.lines[1].visible = step / worldPerPixel >= TIGHT;
  }
}
