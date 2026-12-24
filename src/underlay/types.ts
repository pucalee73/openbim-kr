// 밑그림(링크 파일)의 형상 — 파일 형식과 관계없이 같은 모양 (결정사항 2026-12-24 (2)).
// 좌표는 파일 좌표 그대로(파일 단위). 놓는 자리·단위는 문서의 underlay 객체가 정한다.
import type { Vec3 } from '../geometry/workPlane';

export interface UnderlayLayer {
  readonly name: string;
  /** 0xRRGGBB */
  readonly color: number;
  /** 파일에서 꺼 두거나 동결한 도면층 */
  readonly off: boolean;
}

export interface UnderlayText {
  readonly layer: number;
  readonly color: number;
  readonly p: Vec3;
  /** 글자 방향과 위 방향 (단위 벡터) */
  readonly u: Vec3;
  readonly v: Vec3;
  readonly h: number;
  /** 글자 폭 비율 */
  readonly w: number;
  readonly lines: readonly string[];
  /** 기준점의 자리: 0 = 왼쪽·아래, 1 = 오른쪽·위 */
  readonly ax: number;
  readonly ay: number;
}

export interface UnderlayGeometry {
  readonly layers: readonly UnderlayLayer[];
  /** 모서리마다 9개: 시작, 끝, 중간점(호일 때만) */
  readonly edges: Float64Array;
  /** 1 = 호 */
  readonly arc: Uint8Array;
  readonly edgeLayer: Uint16Array;
  /** 0xRRGGBB */
  readonly edgeColor: Uint32Array;
  /** 한 번에 고를 모서리 묶음(원, 타원, 스플라인 조각). -1 = 따로 */
  readonly edgeGroup: Int32Array;
  /** 삼각형마다 9개 (칠한 해치, 3D 면) */
  readonly tris: Float64Array;
  readonly triLayer: Uint16Array;
  readonly triColor: Uint32Array;
  readonly texts: readonly UnderlayText[];
  /** 3D 형상인가 (아니면 XY 평면의 도면) */
  readonly solid: boolean;
  /** 파일에 적힌 단위 (1 단위 = 몇 mm). 모르면 null */
  readonly unitMm: number | null;
  /** 그리지 못한 것: 종류 → 개수 */
  readonly skipped: Readonly<Record<string, number>>;
}

/** 모서리를 하나씩 쌓아 UnderlayGeometry로 */
export class GeometryBuilder {
  readonly layers: UnderlayLayer[] = [];
  private readonly layerIndex = new Map<string, number>();
  private readonly e: number[] = [];
  private readonly a: number[] = [];
  private readonly el: number[] = [];
  private readonly ec: number[] = [];
  private readonly eg: number[] = [];
  private readonly t: number[] = [];
  private readonly tl: number[] = [];
  private readonly tc: number[] = [];
  readonly texts: UnderlayText[] = [];
  readonly skipped: Record<string, number> = {};
  private groups = 0;

  layer(name: string, color = 0x000000, off = false): number {
    let i = this.layerIndex.get(name);
    if (i === undefined) {
      i = this.layers.length;
      this.layers.push({ name, color, off });
      this.layerIndex.set(name, i);
    }
    return i;
  }
  newGroup(): number {
    return this.groups++;
  }
  line(p: Vec3, q: Vec3, layer: number, color: number, group = -1): void {
    if (![...p, ...q].every(Number.isFinite)) return;
    if (p[0] === q[0] && p[1] === q[1] && p[2] === q[2]) return;
    this.e.push(p[0], p[1], p[2], q[0], q[1], q[2], 0, 0, 0);
    this.a.push(0);
    this.meta(layer, color, group);
  }
  arc(p: Vec3, m: Vec3, q: Vec3, layer: number, color: number, group = -1): void {
    if (![...p, ...q, ...m].every(Number.isFinite)) return;
    // 거의 곧은 호는 선으로 (세 점이 한 줄이면 원을 정할 수 없다)
    const [a, b] = [[m[0] - p[0], m[1] - p[1], m[2] - p[2]], [q[0] - p[0], q[1] - p[1], q[2] - p[2]]] as const;
    const c = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
    if (!(c > 1e-7 * (b[0] ** 2 + b[1] ** 2 + b[2] ** 2))) return this.line(p, q, layer, color, group);
    this.e.push(p[0], p[1], p[2], q[0], q[1], q[2], m[0], m[1], m[2]);
    this.a.push(1);
    this.meta(layer, color, group);
  }
  private meta(layer: number, color: number, group: number): void {
    this.el.push(layer);
    this.ec.push(color);
    this.eg.push(group);
  }
  tri(a: Vec3, b: Vec3, c: Vec3, layer: number, color: number): void {
    this.t.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.tl.push(layer);
    this.tc.push(color);
  }
  skip(kind: string, n = 1): void {
    this.skipped[kind] = (this.skipped[kind] ?? 0) + n;
  }
  build(unitMm: number | null, solid = false): UnderlayGeometry {
    return {
      layers: this.layers,
      edges: Float64Array.from(this.e),
      arc: Uint8Array.from(this.a),
      edgeLayer: Uint16Array.from(this.el),
      edgeColor: Uint32Array.from(this.ec),
      edgeGroup: Int32Array.from(this.eg),
      tris: Float64Array.from(this.t),
      triLayer: Uint16Array.from(this.tl),
      triColor: Uint32Array.from(this.tc),
      texts: this.texts,
      solid,
      unitMm,
      skipped: this.skipped,
    };
  }
}

/** 파일을 읽지 못했을 때 */
export class UnderlayError extends Error {
  constructor(
    readonly code: 'unsupported' | 'damaged' | 'empty',
    message: string,
  ) {
    super(message);
  }
}
