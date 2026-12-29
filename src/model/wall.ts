// 벽: 위치선 + 유형의 레이어(바깥 → 안) → 레이어마다의 평면 도형. 형상은 저장하지 않는다 (결정사항 2026-12-25 (2)).
// 바깥쪽 = 그린 방향의 왼쪽(레빗과 같음: 왼쪽에서 오른쪽으로 그리면 위가 바깥). flipped면 오른쪽.
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { arcInfo, arcMid, bulgeOf, bulgeThrough, loopArea, loopToProfile, reverseLoop, type Loop, type LoopVertex } from './profile';
import type { ModelQuery } from './query';
import type { BuiltinPart, Element, ElementType, PartRole, Point2, Profile, WallLayer, WallLine, WallRecipe } from './types';
import { roundInput } from './units';
import { profileAt, profileTop } from './wallProfile';

/** 위치선: 그린 선이 벽 두께의 어디인가 */
export const WALL_LOCATIONS = ['coreCenter', 'wallCenter', 'finishExterior', 'finishInterior', 'coreExterior', 'coreInterior'] as const;
export type WallLocation = (typeof WALL_LOCATIONS)[number];

export type WallElement = Element & { readonly recipe: WallRecipe };
export const isWall = (el: Element | undefined): el is WallElement => el?.recipe.kind === 'wall';

/** 치수 계산에 필요한 것만 */
type Sized = Pick<WallLayer, 'thickness' | 'part'>;
const thick = (layers: readonly Pick<WallLayer, 'thickness'>[]) => layers.reduce((n, l) => n + l.thickness, 0);
export const wallWidth = (layers: readonly Pick<WallLayer, 'thickness'>[]): number => thick(layers);

/** 구조의 범위 (바깥면에서 잰 거리). 구조가 없으면 벽 전체 */
export function coreSpan(layers: readonly Sized[]): readonly [number, number] {
  const first = layers.findIndex((l) => l.part === 'structure');
  if (first < 0) return [0, thick(layers)];
  const last = layers.length - 1 - [...layers].reverse().findIndex((l) => l.part === 'structure');
  return [thick(layers.slice(0, first)), thick(layers.slice(0, last + 1))];
}

/** 위치선이 바깥면에서 얼마나 안쪽인가 */
export function locationDepth(layers: readonly Sized[], at: WallLocation): number {
  const w = thick(layers);
  const [c0, c1] = coreSpan(layers);
  return { coreCenter: (c0 + c1) / 2, wallCenter: w / 2, finishExterior: 0, finishInterior: w, coreExterior: c0, coreInterior: c1 }[at];
}

const edgeOf = (l: WallLine): Loop => [[l.a[0], l.a[1], l.mid ? bulgeThrough(l.a, l.b, l.mid) : 0], [l.b[0], l.b[1]]];
export const lineOf = (e: Loop): WallLine => {
  const [a, b] = [e[0]!, e[1]!];
  const g = bulgeOf(a);
  return { a: [a[0], a[1]], b: [b[0], b[1]], ...(g ? { mid: arcMid(a, b, g) } : {}) };
};

/** 선을 왼쪽으로 s만큼 나란히 옮긴 것. 호는 중심이 같고, 반지름이 0 이하가 되면 null */
export function offsetEdge(e: Loop, s: number): Loop | null {
  const [a, b] = [e[0]!, e[1]!];
  const g = bulgeOf(a);
  if (!g) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = [(-(b[1] - a[1]) / L) * s, ((b[0] - a[0]) / L) * s] as const;
    return [[a[0] + n[0], a[1] + n[1]], [b[0] + n[0], b[1] + n[1]]];
  }
  const { center: c, radius: R } = arcInfo(a, b, g);
  const k = (R - Math.sign(g) * s) / R; // 왼쪽으로 도는 호(벌지 +)의 왼쪽은 중심 쪽
  if (k <= 1e-9) return null;
  const at = (p: LoopVertex): Point2 => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k];
  return [[...at(a), g], at(b)];
}

/** 벽 하나의 평면 치수 */
export interface WallPlan {
  readonly line: WallLine;
  readonly layers: readonly WallLayer[];
  readonly location: WallLocation;
  readonly flipped: boolean;
  /** 위치선이 location 자리에서 안쪽으로 얼마나 떨어졌나 (익스플로드한 조각: 나누기 전 벽의 선을 그대로 쓴다) */
  readonly offset?: number;
}

/** 위치선이 바깥면에서 얼마나 안쪽인가. 익스플로드한 조각은 선이 벽 두께 밖에 있을 수 있다 */
export const lineDepth = (w: Pick<WallPlan, 'layers' | 'location' | 'offset'>): number => locationDepth(w.layers, w.location) + (w.offset ?? 0);

/** 바깥면에서 d0~d1 깊이의 띠 (반시계 프로파일). 호의 반지름이 두께를 못 견디면 null */
export function wallBand(w: WallPlan, d0: number, d1: number): Profile | null {
  const ref = lineDepth(w);
  const side = w.flipped ? -1 : 1;
  const e = edgeOf(w.line);
  const p = offsetEdge(e, side * (ref - d0));
  const q = offsetEdge(e, side * (ref - d1));
  if (!p || !q) return null;
  const g = bulgeOf(e[0]!);
  const loop: LoopVertex[] = [[p[0]![0], p[0]![1], g], [p[1]![0], p[1]![1]], [q[1]![0], q[1]![1], -g], [q[0]![0], q[0]![1]]];
  return loopToProfile(loopArea(loop) < 0 ? reverseLoop(loop) : loop);
}

/** 깊이 d(바깥면에서)에 있는 선 */
export function wallEdge(w: WallPlan, d: number): Loop | null {
  return offsetEdge(edgeOf(w.line), (w.flipped ? -1 : 1) * (lineDepth(w) - d));
}

export interface WallBand {
  readonly part: PartRole;
  /** 레이어에 정한 재료 (없으면 기본 재료) */
  readonly material?: GlobalId;
  readonly profile: Profile;
}

/** 비운 자리를 뺀 레이어마다의 띠. 만들 수 없으면 null */
export function wallBands(w: WallPlan): WallBand[] | null {
  const out: WallBand[] = [];
  let d = 0;
  for (const l of w.layers) {
    if (!l.gap) {
      const profile = wallBand(w, d, d + l.thickness);
      if (!profile) return null;
      out.push({ part: l.part, ...(l.material ? { material: l.material } : {}), profile });
    }
    d += l.thickness;
  }
  return out;
}

export const typeLayers = (type: ElementType | undefined): readonly WallLayer[] => type?.layers ?? [];

export function wallPlan(el: WallElement, q: ModelQuery, registry: ParameterRegistry): WallPlan {
  return {
    line: el.recipe.line,
    layers: typeLayers(q.typeOf(el.id)),
    location: registry.valueOf(el.params, 'locationLine') as WallLocation,
    flipped: registry.valueOf(el.params, 'flipped') === true,
    offset: Number(registry.valueOf(el.params, 'lineOffset')),
  };
}

/** 벽의 맨 위: 프로파일을 고쳤으면 그 꼭대기까지 */
export function wallHeight(el: WallElement, q: ModelQuery, registry: ParameterRegistry): number {
  const h = wallBaseHeight(el, q, registry);
  return el.recipe.profile ? profileTop(profileAt(el.recipe.profile, h)) : h;
}

/** 프로파일을 고치기 전의 벽 높이: 상단 구속이 있으면 그 레벨 + 상단 간격띄우기까지, 없으면 높이 값 */
export function wallBaseHeight(el: WallElement, q: ModelQuery, registry: ParameterRegistry): number {
  const topId = registry.valueOf(el.params, 'topLevel');
  const top = topId ? q.get(String(topId), 'level') : undefined;
  if (!top) return Number(registry.valueOf(el.params, 'height'));
  return top.elevation + Number(registry.valueOf(el.params, 'topOffset')) - q.baseZ(el, registry);
}

export function lineLength(l: WallLine): number {
  const e = edgeOf(l);
  const g = bulgeOf(e[0]!);
  if (!g) return Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
  const i = arcInfo(e[0]!, e[1]!, g);
  return Math.abs(i.sweep) * i.radius;
}

/** 위치선 종류를 바꿔도 벽이 제자리에 있게 선을 옮긴다. 옮길 수 없으면 null */
export function relocated(w: WallPlan, to: WallLocation): WallLine | null {
  const e = wallEdge(w, locationDepth(w.layers, to));
  return e && lineOf(e);
}

export const roundLine = (l: WallLine): WallLine => {
  const r = (p: Point2): Point2 => [roundInput(p[0]), roundInput(p[1])];
  return { a: r(l.a), b: r(l.b), ...(l.mid ? { mid: l.mid } : {}) };
};

/** 처음 들어 있는 재료: 이름과 잘린 선 굵기 (출력 mm, 12-25 콜리) */
export const MATERIAL_PRESETS = { 콘크리트: 0.25, 벽돌: 0.15, 일반석재: 0.15, 단열재: 0.1, 석고보드: 0.1, 각상: 0.1, 스터드: 0.1, 공기층: 0.1, 경량기포: 0.1, '시멘트몰탈(온수난방)': 0.1, 지정마루: 0.1, 'PVC 창틀': 0.1, 유리: 0.1, 목재: 0.1, 철재: 0.1 } as const;
export type MaterialPreset = keyof typeof MATERIAL_PRESETS;
/** 처음부터 투명한 재료 (%) */
export const PRESET_TRANSPARENCY: Partial<Record<MaterialPreset, number>> = { 유리: 70 };
/** 재료의 기본색 (루시가 정한 값). 공기로 채운 자리는 따로 투명하게 그린다 */
export const PRESET_COLORS: Partial<Record<MaterialPreset, string>> = {
  콘크리트: '#b9b8b3', 벽돌: '#a65a42', 일반석재: '#cbc5b8', 단열재: '#ecd9a6', 석고보드: '#f0eee9', 각상: '#d3b58d', 스터드: '#b4bac0', 경량기포: '#d8d5cd',
  '시멘트몰탈(온수난방)': '#a8a6a1', 지정마루: '#bb8e62', 'PVC 창틀': '#f2f2ef', 유리: '#b9d6df', 목재: '#ae7c50', 철재: '#5c6167',
};
/** 요소 구분의 기본 재료 (12-25 콜리) */
export const DEFAULT_MATERIALS = { structure: '콘크리트', exterior: '일반석재', interior: '석고보드' } as const satisfies Partial<Record<BuiltinPart, MaterialPreset>>;

/** 처음 들어 있는 벽 유형 (12-25 콜리: 외벽 벽돌 90 + 공기층 30 + 단열재 100, 콘크리트에서 내부 마감면까지 50) */
export interface WallTypePreset {
  readonly name: string;
  readonly layers: readonly (Omit<WallLayer, 'material'> & { readonly material: MaterialPreset })[];
}
type PresetLayer = WallTypePreset['layers'][number];
const board: PresetLayer = { material: '석고보드', thickness: 9.5, part: 'interior' };
const batten: PresetLayer = { material: '각상', thickness: 31, part: 'interior', air: true };
const concrete: PresetLayer = { material: '콘크리트', thickness: 200, part: 'structure' };
export const WALL_PRESETS: readonly WallTypePreset[] = [
  {
    name: '외벽 - 벽돌 90 + 단열재 100 + 콘크리트 200',
    layers: [{ material: '벽돌', thickness: 90, part: 'exterior' }, { material: '공기층', thickness: 30, part: 'exterior', air: true }, { material: '단열재', thickness: 100, part: 'exterior' }, concrete, batten, board, board],
  },
  { name: '내벽 - 콘크리트 200', layers: [board, board, batten, concrete, batten, board, board] },
  { name: '칸막이 - 경량 스터드 65', layers: [board, board, { material: '스터드', thickness: 65, part: 'interior', air: true }, board, board] },
];
