// 밑그림(링크 파일)의 형상 — 파일 형식과 관계없이 같은 모양 (결정사항 2026-12-24 (2)).
// 좌표는 파일 좌표 그대로(파일 단위). 놓는 자리·단위는 문서의 underlay 객체가 정한다.
import type { CutHatch } from '../model/types';
import type { Vec3 } from '../geometry/workPlane';
import { pathEdges, type FoundEdge } from './meshEdges';

export interface UnderlayLayer {
  readonly name: string;
  /** 0xRRGGBB */
  readonly color: number;
  /** 파일에서 꺼 두거나 동결한 도면층 */
  readonly off: boolean;
  /** `.obm`: 이 도면층의 요소 구분. 사용자가 만든 구분이면 없고 이름으로 찾는다 */
  readonly part?: string;
}

/** 링크한 `.obm`의 재료와 마감색 한 벌 */
export interface UnderlayMaterial {
  readonly name: string;
  /** 잘린 선 굵기 (출력 mm) */
  readonly weight: number;
  readonly color: number;
  /** 투명도 (%) */
  readonly transparency: number;
  /** 잘린 면의 해치 */
  readonly hatch?: CutHatch;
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
  /** 글자 줄의 길이 (있으면 글꼴이 달라도 여기에 맞춘다) */
  readonly len?: number;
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
  /** 삼각형이 속한 물체 (면 고르기에서 같은 물체 안에서만 잇는다) */
  readonly triOwner: Uint32Array;
  readonly texts: readonly UnderlayText[];
  /** 3D 형상인가 (아니면 XY 평면의 도면) */
  readonly solid: boolean;
  /** 파일에 적힌 단위 (1 단위 = 몇 mm). 모르면 null */
  readonly unitMm: number | null;
  /** 그리지 못한 것: 종류 → 개수 */
  readonly skipped: Readonly<Record<string, number>>;
  /** 그림 (이미지 파일, 스캔한 PDF). 왼쪽 아래가 원점, 크기는 파일 단위 */
  readonly image?: { readonly bitmap: ImageBitmap; readonly w: number; readonly h: number };
  /** Y축이 위인 형식이라 처음에 세워 놓는다 (FBX, glTF) */
  readonly yUp?: boolean;
  /** 우리 모델(`.obm`)이면: 잘린 선과 도면 내보내기에 쓰는 것 */
  readonly model?: {
    readonly materials: readonly UnderlayMaterial[];
    readonly triMaterial: Uint16Array;
    /** 곡면 윤곽선 후보: 두 점과 양쪽 면의 법선 (열두 수씩) */
    readonly outline: Float64Array;
    readonly outlineLayer: Uint16Array;
    /** 문·창·가구처럼 이웃과 이어 그리지 않는 물체 (triOwner의 번호) */
    readonly apart: ReadonlySet<number>;
    /** 파일의 모델과 그 안에 부착한 모델의 수 */
    readonly count: number;
  };
  /** PDF의 쪽수 */
  readonly pages?: number;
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
  private readonly to: number[] = [];
  private owners = 1;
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
    const [chord, half] = [b[0] ** 2 + b[1] ** 2 + b[2] ** 2, a[0] ** 2 + a[1] ** 2 + a[2] ** 2];
    if (chord < 1e-10 * half) return; // 시작과 끝이 겹쳐 원을 정할 수 없다
    if (!(c > 2e-4 * chord) || !(c > 1e-7 * half)) return this.line(p, q, layer, color, group);
    this.e.push(p[0], p[1], p[2], q[0], q[1], q[2], m[0], m[1], m[2]);
    this.a.push(1);
    this.meta(layer, color, group);
  }
  private meta(layer: number, color: number, group: number): void {
    this.el.push(layer);
    this.ec.push(color);
    this.eg.push(group);
  }
  newOwner(): number {
    return this.owners++;
  }
  /** 메시에서 되살린 모서리들 */
  found(list: readonly FoundEdge[], at: (p: Vec3) => Vec3, layer: number, color: number): void {
    const groups = new Map<number, number>();
    for (const e of list) {
      let g = -1;
      if (e.group >= 0) {
        g = groups.get(e.group) ?? this.newGroup();
        groups.set(e.group, g);
      }
      const p = e.pts.map(at);
      if (p.length === 3) this.arc(p[0]!, p[1]!, p[2]!, layer, color, g);
      else this.line(p[0]!, p[1]!, layer, color, g);
    }
  }
  /** 이어진 점들에서 직선·원호를 되살려 넣는다 */
  path(pts: readonly Vec3[], closed: boolean, tol: number, layer: number, color: number): void {
    const out: FoundEdge[] = [];
    pathEdges(closed && pts.length > 2 ? [...pts, pts[0]!] : pts, tol, { n: 0 }, out);
    this.found(out, (p) => p, layer, color);
  }
  /** 정확한 곡선 (at: 0~1 → 점). 직선·원호는 그대로, 나머지는 잘게 나눠 한 묶음으로 */
  curve(at: (t: number) => Vec3, closed: boolean, classify: (p: readonly Vec3[]) => Vec3[] | null, layer: number, color: number, n = 48): void {
    const spans = closed ? ([[0, 0.5], [0.5, 1]] as const) : ([[0, 1]] as const);
    const parts = spans.map(([a, b]) => classify([0, 0.25, 0.5, 0.75, 1].map((t) => at(a + (b - a) * t))));
    if (parts.every((p) => p)) {
      const g = closed ? this.newGroup() : -1;
      for (const p of parts) p!.length === 3 ? this.arc(p![0]!, p![1]!, p![2]!, layer, color, g) : this.line(p![0]!, p![1]!, layer, color, g);
      return;
    }
    const g = this.newGroup();
    let p = at(0);
    for (let i = 1; i <= n; i++) {
      const q = at(i / n);
      this.line(p, q, layer, color, g);
      p = q;
    }
  }
  tri(a: Vec3, b: Vec3, c: Vec3, layer: number, color: number, owner = 0): void {
    this.t.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.tl.push(layer);
    this.tc.push(color);
    this.to.push(owner);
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
      triOwner: Uint32Array.from(this.to),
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
    readonly code: 'unsupported' | 'damaged' | 'empty' | 'tooNew',
    message: string,
  ) {
    super(message);
  }
}
