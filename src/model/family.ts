// 패밀리(문·창): 파라미터와 수식 → 값 → 형상. 형상은 저장하지 않는다 (결정사항 2026-12-26 (6)).
// 좌표계(types.ts FamilyForm): 원점 = 개구부 아래 가운데, x = 폭, y = 실외 쪽 +(0 = 벽 구조의 중심), z = 위.
import { intersect, regionOf, unite, type Region } from '../geometry/clip';
import type { SolidForm } from '../geometry/kernel';
import { evaluate, ExprError, NAME, namesIn, RESERVED, type ExprValue } from './expr';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { arcInfo, bulgeThrough, checkProfile, loopArea, loopToProfile, reverseLoop, type LoopVertex } from './profile';
import type { ModelQuery } from './query';
import { AIR, isHollow, FLOOR_CATEGORIES, PART_ROLES, WALL_CATEGORIES } from './types';
import { checkPath3d } from './forms';
import type { BuiltinPart, Element, ElementType, Expr, Family, FamilyCategory, FamilyDef, FamilyForm, FamilyLine, FamilyNested, NestedFamily, FamilyParam, FamilyRecipe, FamilyRepeat, FamilyRing, FloorCategory, FamilyValues, FamilyVoid, ModelDoc, ParamValue, PartRole, Point2, Point3, Profile, WallLayer, WallLine } from './types';
import { FOLDING_DOOR } from './foldingDoor';
import { STAIR_PRESETS } from './stairPresets';
import { STAIR_RAILING, type PresetNested } from './stairRailing';
import { coreSpan, isWall, lineDepth, wallBand, wallPlan, wallWidth, type WallElement } from './wall';
import { WallJoins } from './wallJoin';

export type FamilyElement = Element & { readonly recipe: FamilyRecipe };
export const isFamily = (el: Element | undefined): el is FamilyElement => el?.recipe.kind === 'family';

/** 벽에 붙지 않고 바닥 위에 놓는 분류 */
export const onFloor = (c: FamilyCategory): c is FloorCategory => (FLOOR_CATEGORIES as readonly string[]).includes(c);
/** 바닥 위에 놓은 패밀리 */
export const isFloorFamily = (el: Element | undefined): boolean => isFamily(el) && !WALL_CATEGORIES.some((c) => CLASS_OF[c] === el.ifcClass);

/** 수식에서 쓰는 이름: 층 높이(이 레벨에서 다음 레벨까지), 되풀이의 차례(0부터), 벽의 겉 마감 두께. 같은 이름의 파라미터가 있으면 파라미터가 먼저다 */
export const SOFT_KEYS = ['levelH', 'i', 'skin'] as const;
/** 위에 레벨이 없을 때의 층 높이 */
export const DEFAULT_LEVEL_H = 3000;
export function levelHeight(q: ModelQuery, levelId: GlobalId | undefined): number {
  const z = q.get(levelId ?? '', 'level')?.elevation;
  const up = z === undefined ? [] : q.levels().map((l) => l.elevation).filter((e) => e > z + 0.01);
  return up.length ? Math.min(...up) - z! : DEFAULT_LEVEL_H;
}
/** 되풀이할 수 있는 개수 */
export const MAX_REPEAT = 500;

/** 벽을 뚫는 크기: 모든 패밀리에 있어야 하는 파라미터 */
export const SIZE_KEYS = ['W', 'H'] as const;
/**
 * 수식에서 쓸 수 있는 벽의 값. y 좌표: 실외면·실내면, 구조의 실외 쪽·실내 쪽, 측면 마감의 안팎이 만날 수 있는 범위(jointOut·jointIn).
 * hasCore = 구조가 있는 벽인가
 */
export const HOST_KEYS = ['wallOut', 'wallIn', 'coreOut', 'coreIn', 'jointOut', 'jointIn', 'hasCore'] as const;
export const CLASS_OF = { window: 'IfcWindow', door: 'IfcDoor', opening: 'IfcOpeningElement', furniture: 'IfcFurniture', sanitary: 'IfcSanitaryTerminal', stair: 'IfcStair', railing: 'IfcRailing', generic: 'IfcBuildingElementProxy' } as const satisfies Record<FamilyCategory, string>;
/** 놓을 때의 씰 높이 (mm) */
export const DEFAULT_SILL: Readonly<Record<FamilyCategory, number>> = { window: 900, door: 0, opening: 0, furniture: 0, sanitary: 0, stair: 0, railing: 0, generic: 0 };

export class FamilyError extends Error {}

/** 벽에서의 자리. x·y는 단위 벡터(레벨 평면), 면들은 y 좌표 */
export interface HostFrame {
  readonly origin: Point2;
  readonly x: Point2;
  readonly y: Point2;
  readonly wallOut: number;
  readonly wallIn: number;
  readonly coreOut: number;
  readonly coreIn: number;
  /**
   * 내부 측면 마감과 외부 측면 마감이 만날 수 있는 범위. 보통은 구조의 두께 안.
   * 양쪽이 모두 내부마감인 벽은 두 값이 실외면(내부 마감이 벽 전체를 감싼다), 모두 외부마감이면 실내면
   */
  readonly jointOut: number;
  readonly jointIn: number;
  readonly hasCore: boolean;
  /** 외부마감이 실내 쪽에 있다 (문·창을 뒤집었다): 보이드의 안팎도 바꿔서 뚫는다 */
  readonly swapped: boolean;
  /** 벽 선을 따라 잰 자리와 벽 선의 길이 */
  readonly s: number;
  readonly length: number;
  /** 곡면 벽의 반지름 (곧은 벽은 0) */
  readonly radius: number;
  /** 기준면에서 올린 높이 (안에 든 패밀리) */
  readonly up?: number;
  /** 벽에서 두께 방향으로 옮긴 거리. 벽의 면들(wallOut …)은 옮기기 전의 값 그대로라, 벽에 맞춘 형상도 통째로 옮겨진다 */
  readonly shift?: number;
  /** 층 높이 (없으면 3,000) */
  readonly levelH?: number;
  /** 벽의 겉 마감: 실외 쪽 첫 레이어가 외부마감이고 속이 찬 것일 때 */
  readonly skin?: { readonly thickness: number; readonly material: GlobalId | null; readonly finish?: GlobalId };
  /** 벽의 내부마감 가운데 가장 얇은 것(같으면 실내 쪽)과 그것을 가진 벽(익스플로드한 조각): 개구부의 옆면을 막는 재료 */
  readonly board?: { readonly thickness: number; readonly material: GlobalId | null; readonly finish?: GlobalId; readonly wall: GlobalId };
}

/** 벽이 없는 곳에서 미리 계산해 볼 때 (검사, IFC의 자기 좌표계) */
export const sampleFrame = (f: Partial<HostFrame> = {}): HostFrame => ({ origin: [0, 0], x: [1, 0], y: [0, 1], wallOut: 320, wallIn: -150, coreOut: 100, coreIn: -100, jointOut: 100, jointIn: -100, hasCore: true, swapped: false, s: 0, length: 1e6, radius: 0, ...f });

/** 벽 선 위에서 가장 가까운 점: 시작에서의 거리, 그 자리의 점과 왼쪽 방향 */
export function onLine(l: WallLine, p: Point2): { s: number; length: number; at: Point2; left: Point2; radius: number } {
  const g = l.mid ? bulgeThrough(l.a, l.b, l.mid) : 0;
  if (!g) {
    const length = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
    const d: Point2 = [(l.b[0] - l.a[0]) / length, (l.b[1] - l.a[1]) / length];
    const s = (p[0] - l.a[0]) * d[0] + (p[1] - l.a[1]) * d[1];
    return { s, length, at: [l.a[0] + d[0] * s, l.a[1] + d[1] * s], left: [-d[1], d[0]], radius: 0 };
  }
  const { center: c, radius: R, sweep, startAngle } = arcInfo(l.a, l.b, g);
  const [half, sgn, tau] = [Math.abs(sweep) / 2, Math.sign(sweep), Math.PI * 2];
  let t = sgn * (Math.atan2(p[1] - c[1], p[0] - c[0]) - startAngle) - half; // 호의 가운데에서
  t = ((((t + Math.PI) % tau) + tau) % tau) - Math.PI + half;
  const ang = startAngle + sgn * t;
  const out: Point2 = [Math.cos(ang), Math.sin(ang)];
  return { s: t * R, length: Math.abs(sweep) * R, at: [c[0] + out[0] * R, c[1] + out[1] * R], left: [-sgn * out[0] || 0, -sgn * out[1] || 0], radius: R };
}

/** 벽 선을 따라 시작에서 s만큼 간 점 */
export function pointOnLine(l: WallLine, s: number): Point2 {
  const g = l.mid ? bulgeThrough(l.a, l.b, l.mid) : 0;
  if (!g) {
    const k = s / Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
    return [l.a[0] + (l.b[0] - l.a[0]) * k, l.a[1] + (l.b[1] - l.a[1]) * k];
  }
  const { center: c, radius: R, sweep, startAngle } = arcInfo(l.a, l.b, g);
  const t = startAngle + (Math.sign(sweep) * s) / R;
  return [c[0] + Math.cos(t) * R, c[1] + Math.sin(t) * R];
}

/** 벽의 어디에 놓이는가. 벽을 익스플로드했으면 조각들을 합친 두께로 */
export function hostFrame(q: ModelQuery, registry: ParameterRegistry, wall: WallElement, at: Point2, faceFlipped = false): HostFrame {
  const plan = wallPlan(wall, q, registry);
  const on = onLine(plan.line, at);
  const side = plan.flipped ? -1 : 1;
  const ref = lineDepth(plan);
  const [c0, c1] = coreSpan(plan.layers);
  const mid = side * (ref - (c0 + c1) / 2);
  // 벽 선에서 왼쪽으로 잰 두 면과 레이어마다의 가운데 (익스플로드한 다른 조각까지)
  const faces = [ref, ref - wallWidth(plan.layers)].map((v) => side * v);
  const layers: { part: PartRole; o: number; l: WallLayer; wall: GlobalId }[] = [];
  const stack = (p: typeof plan, k: number, shift: number, wall: GlobalId) => {
    let d = lineDepth(p);
    for (const l of p.layers) {
      layers.push({ part: l.part, l, wall, o: k * (d - l.thickness / 2) + shift });
      d -= l.thickness;
    }
  };
  stack(plan, side, 0, wall.id);
  for (const m of WallJoins.of(q, registry).mates(wall.id)) {
    const el = q.get(m.id, 'element');
    if (!isWall(el)) continue;
    const p = wallPlan(el, q, registry);
    const k = p.flipped ? -1 : 1;
    stack(p, k, m.shift, m.id);
    faces.push(k * lineDepth(p) + m.shift, k * (lineDepth(p) - wallWidth(p.layers)) + m.shift);
  }
  const face = faceFlipped ? -1 : 1;
  const across = (o: number) => side * face * (o - mid);
  const out = faces.map(across);
  const [coreOut, coreIn] = [(c1 - c0) / 2, (c0 - c1) / 2];
  const at_ = (part: PartRole) => layers.filter((l) => l.part === part).map((l) => across(l.o));
  const [ext, int] = [at_('exterior'), at_('interior')];
  const hasCore = layers.some((l) => l.part !== 'interior' && l.part !== 'exterior');
  const mean = (v: readonly number[]) => v.reduce((n, x) => n + x, 0) / v.length;
  const both = (v: readonly number[]) => v.length > 0 && (!hasCore || (Math.max(...v) > coreOut && Math.min(...v) < coreIn));
  const swapped = ext.length && int.length ? mean(ext) < mean(int) : !both(ext) && !both(int) && (ext.length ? mean(ext) < 0 : int.length > 0 && mean(int) > 0);
  const [outer, inner] = swapped ? [int, ext] : [ext, int];
  const wallOut = Math.max(...out);
  const wallIn = Math.min(...out);
  const joint: readonly [number, number] = !outer.length && both(inner) ? [wallOut, wallOut] : !inner.length && both(outer) ? [wallIn, wallIn] : hasCore ? [coreOut, coreIn] : [(Math.min(...outer) + Math.max(...inner)) / 2, (Math.min(...outer) + Math.max(...inner)) / 2];
  const first = layers.reduce((a, b) => (across(b.o) > across(a.o) ? b : a)).l;
  const skin = first.part === 'exterior' && !isHollow(first) ? { thickness: first.thickness, material: first.material ?? q.defaultMaterial('exterior'), ...(first.finish ? { finish: first.finish } : {}) } : null;
  const thin = layers.filter((x) => x.part === 'interior' && !isHollow(x.l)).sort((a, b) => a.l.thickness - b.l.thickness || across(a.o) - across(b.o))[0];
  const board = thin && { thickness: thin.l.thickness, material: thin.l.material ?? q.defaultMaterial('interior'), ...(thin.l.finish ? { finish: thin.l.finish } : {}), wall: thin.wall };
  const y: Point2 = [on.left[0] * side * face || 0, on.left[1] * side * face || 0];
  return {
    origin: [on.at[0] + on.left[0] * mid, on.at[1] + on.left[1] * mid],
    x: [y[1], -y[0] || 0], y,
    wallOut, wallIn, coreOut, coreIn, jointOut: joint[0], jointIn: joint[1], hasCore, swapped,
    s: on.s, length: on.length, radius: on.radius, ...(skin ? { skin } : {}), ...(board ? { board } : {}),
  };
}

/** 벽 요소가 없는 곳에 놓은 문·창의 자리. 뚫을 벽이 없으니 구조와의 틈도 없다 */
export function freeFrame(r: Pick<FamilyRecipe, 'at' | 'free' | 'faceFlipped'>): HostFrame {
  const { angle, thickness } = r.free!;
  const a = (angle * Math.PI) / 180 + (r.faceFlipped ? Math.PI : 0);
  const y: Point2 = [Math.cos(a), Math.sin(a)];
  const h = thickness / 2;
  return { origin: r.at, x: [y[1], -y[0]], y, wallOut: h, wallIn: -h, coreOut: h, coreIn: -h, jointOut: h, jointIn: -h, hasCore: false, swapped: false, s: 0, length: Infinity, radius: 0 };
}

/** 벡터를 각도(도)만큼 돌린다 */
const rotated = (v: Point2, angle: number): Point2 => {
  const a = (angle * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)].map((k) => (Math.abs(k) < 1e-12 ? 0 : k)) as [number, number];
  return [v[0] * c - v[1] * s || 0, v[0] * s + v[1] * c || 0];
};

/** 바닥 위에 놓는 자리. angle = 돌아간 각도(도). 앞 = −y */
export function floorFrame(at: Point2, angle = 0, levelH = DEFAULT_LEVEL_H): HostFrame {
  const a = (angle * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)].map((v) => (Math.abs(v) < 1e-12 ? 0 : v)) as [number, number];
  return { origin: at, x: [c, s], y: [-s || 0, c], wallOut: 0, wallIn: 0, coreOut: 0, coreIn: 0, jointOut: 0, jointIn: 0, hasCore: false, swapped: false, s: 0, length: Infinity, radius: 0, levelH };
}

// ───────── 값 ─────────
export type Lookup = (name: string) => ExprValue;

/** 파라미터 값을 돌려주는 함수: 수식이 있으면 계산하고, 없으면 인스턴스·유형·기본값 차례. 서로 물고 도는 수식은 오류 */
export function lookup(family: Pick<Family, 'params'>, type: FamilyValues, instance: FamilyValues, host: HostFrame): Lookup {
  const byKey = new Map(family.params.map((p) => [p.key, p]));
  const done = new Map<string, ExprValue>();
  const busy = new Set<string>();
  const get: Lookup = (name) => {
    if ((HOST_KEYS as readonly string[]).includes(name)) return host[name as (typeof HOST_KEYS)[number]];
    if (done.has(name)) return done.get(name)!;
    const p = byKey.get(name);
    if (!p && name === 'levelH') return host.levelH ?? DEFAULT_LEVEL_H;
    if (!p && name === 'skin') return host.skin?.thickness ?? 0;
    if (!p) throw new ExprError(`없는 파라미터: ${name}`);
    if (busy.has(name)) throw new ExprError(`수식이 서로 물고 돎: ${name}`);
    busy.add(name);
    const own = p.scope === 'type' ? type : instance;
    const v = p.formula ? evaluate(p.formula, get) : ((Object.hasOwn(own, name) ? own[name]! : p.value) as ExprValue);
    if (p.formula && !fitsType(p, v)) throw new ExprError(`${p.name}: 수식의 결과가 자료형과 맞지 않음`);
    busy.delete(name);
    done.set(name, v);
    return v;
  };
  return get;
}

export const fitsType = (p: Pick<FamilyParam, 'dataType'>, v: ParamValue): boolean =>
  p.dataType === 'length' || p.dataType === 'number' ? typeof v === 'number' && Number.isFinite(v) : p.dataType === 'boolean' ? typeof v === 'boolean' : p.dataType === 'text' ? typeof v === 'string' : v === null || typeof v === 'string';

// ───────── 형상 ─────────
export interface FamilySolid {
  readonly id: GlobalId;
  readonly part: PartRole;
  readonly material: GlobalId | null;
  readonly finish?: GlobalId;
  readonly solid: SolidForm;
  /** 안에 든 패밀리의 것이면 그것의 id (FamilyNested.id, 가장 바깥 겹) */
  readonly nest?: GlobalId;
}
/** 안에 든 패밀리 하나를 만든 것 */
export interface NestedShape {
  readonly item: FamilyNested;
  /** 되풀이의 차례 (0부터) */
  readonly turn: number;
  /** 바깥 패밀리의 좌표에서 (좌우 뒤집기까지 셈한 자리) */
  readonly at: readonly [number, number, number];
  readonly handFlipped: boolean;
  /** 바깥 패밀리에서 돌아간 각도 (도) */
  readonly angle: number;
  /** 바깥에서 넘겨받은 값 */
  readonly values: FamilyValues;
  readonly shape: FamilyShape;
  /** 자기 원점을 [0, 0, 0]에 둔 형상 (IFC) */
  local(): FamilyShape;
}
/** 정면에서 본 보이드 [왼쪽, 아래, 오른쪽, 위] (자기 좌표) */
export type VoidRect = readonly [number, number, number, number];
export interface FamilyShape {
  readonly voids: Readonly<Record<FamilyVoid['part'], VoidRect>>;
  /** 깊이에 따라 더 크게 뚫는 자리. from·to는 y */
  readonly deep: readonly { readonly part: FamilyVoid['part']; readonly rect: VoidRect; readonly from: number; readonly to: number }[];
  readonly width: number;
  readonly height: number;
  readonly get: Lookup;
  /** 안에 든 것까지 모두 */
  readonly solids: readonly FamilySolid[];
  /** 이 패밀리 자신의 형상만 */
  readonly own: readonly FamilySolid[];
  readonly nested: readonly NestedShape[];
  /** 평면 기호 (레벨 평면) */
  readonly symbol: readonly WallLine[];
}

export const VOID_PARTS = ['structure', 'interior', 'exterior'] as const satisfies readonly FamilyVoid['part'][];
const VOID_NAMES: Readonly<Record<FamilyVoid['part'], string>> = { structure: '구조 보이드', interior: '내부 보이드', exterior: '외부 보이드' };

const within = <T>(label: string, f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof ExprError) throw new FamilyError(`${label}: ${e.message}`);
    throw e;
  }
};

/** 구분을 따로 정하지 않은 형상(창틀, 유리, 문짝)의 구분 */
export const defaultPart = (category: FamilyCategory): PartRole => ({ window: 'fenestration', door: 'fenestration', opening: 'none', furniture: 'furniture', sanitary: 'furniture', stair: 'structure', railing: 'interior', generic: 'none' } as const)[category];

/** 패밀리를 그 자리에 만든다. 만들 수 없으면 FamilyError (까닭은 화면에 그대로 보여 준다) */
export function buildFamily(family: FamilyDef, type: FamilyValues, recipe: Pick<FamilyRecipe, 'values' | 'handFlipped'>, host: HostFrame): FamilyShape {
  const get = lookup(family, type, recipe.values ?? {}, host);
  for (const p of family.params) within(p.name, () => get(p.key));
  // 되풀이하는 형상 안에서는 i가 차례
  let turn: number | null = null;
  const has = (name: string) => family.params.some((p) => p.key === name);
  const look: Lookup = (name) => (name === 'i' && !has('i') ? (turn ?? 0) : get(name));
  const num = (e: Expr): number => {
    const v = typeof e === 'number' ? e : evaluate(e, look);
    if (typeof v !== 'number') throw new ExprError(`숫자가 아님: ${String(e)}`);
    return v;
  };
  const shown = (when?: string): boolean => {
    if (!when) return true;
    const v = evaluate(when, look);
    if (typeof v !== 'boolean') throw new ExprError(`보이는 조건이 예/아니오가 아님: ${when}`);
    return v;
  };
  const [width, height] = SIZE_KEYS.map((k) => Number(get(k))) as [number, number];
  if (!(width >= 1) || !(height >= 1)) throw new FamilyError('폭과 높이는 1 mm 이상이어야 함');
  const hand = recipe.handFlipped ? -1 : 1;
  /** 자기 좌표 (x, y) → 레벨 평면 */
  const planOf = (o: Point2) => (x: number, y: number): Point2 => [o[0] + host.x[0] * x * hand + host.y[0] * y, o[1] + host.x[1] * x * hand + host.y[1] * y];
  const plan = planOf(host.origin);
  /** 되풀이하는 만큼, 옮긴 거리를 주며 만든다 */
  const each = <T>(repeat: FamilyRepeat | undefined, make: (d: readonly [number, number, number], k: number) => readonly T[]): T[] => {
    if (!repeat) return [...make([0, 0, 0], 0)];
    const n = Math.floor(num(repeat.count) + 1e-6);
    if (n > MAX_REPEAT) throw new ExprError(`되풀이가 너무 많음: ${n}개 (${MAX_REPEAT}개까지)`);
    const out: T[] = [];
    try {
      for (let k = 0; k < n; k++) {
        turn = k;
        out.push(...make((repeat.step ?? [0, 0, 0]).map((e) => num(e) * k) as [number, number, number], k));
      }
    } finally {
      turn = null;
    }
    return out;
  };
  const ring = (r: FamilyRing): Point2[] => {
    if ('points' in r) {
      const at = (p: readonly [Expr, Expr]): Point2 => [num(p[0]), num(p[1])];
      const all = r.points.flatMap((p): Point2[] => {
        if (!('repeat' in p)) return [at(p)];
        const n = Math.floor(num(p.repeat) + 1e-6);
        if (n > MAX_REPEAT) throw new ExprError(`되풀이가 너무 많음: ${n}개 (${MAX_REPEAT}개까지)`);
        // 형상도 되풀이하는 것이면 묶음 안의 i는 묶음의 차례
        const outer = turn;
        try {
          return Array.from({ length: Math.max(0, n) }, (_, k) => ((turn = k), p.points.map(at))).flat();
        } finally {
          turn = outer;
        }
      });
      return all.filter((p, k) => ((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= 0.01)(all[(k || all.length) - 1]!));
    }
    const [x0, y0, x1, y1] = r.rect.map(num) as [number, number, number, number];
    if (!(x1 - x0 >= 0.01) || !(y1 - y0 >= 0.01)) throw new ExprError('사각형의 크기가 0 이하');
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  };
  const size: VoidRect = [-width / 2, 0, width / 2, height];
  const voids: Record<FamilyVoid['part'], VoidRect> = { structure: size, interior: size, exterior: size };
  const deep: FamilyShape['deep'][number][] = [];
  const rectOf = (r: FamilyVoid['rect']): VoidRect => {
    const [x0, z0, x1, z1] = r.map(num) as [number, number, number, number];
    if (!(x1 - x0 >= 1) || !(z1 - z0 >= 1)) throw new ExprError('크기가 1 mm 미만');
    return hand > 0 ? [x0, z0, x1, z1] : [-x1, z0, -x0, z1];
  };
  for (const v of family.voids ?? []) {
    within(VOID_NAMES[v.part], () => {
      voids[v.part] = rectOf(v.rect);
      for (const d of v.deep ?? []) {
        if (!shown(d.when)) continue;
        const [from, to] = [num(d.from), num(d.to)];
        if (to - from >= 0.01) deep.push({ part: v.part, rect: rectOf(d.rect), from, to });
      }
    });
  }
  const own = family.forms.flatMap((f): FamilySolid[] =>
    within(f.name, () => each(f.repeat, (d): FamilySolid[] => {
      const up = (host.up ?? 0) + d[2];
      const o = plan(d[0], d[1]);
      const plan1 = planOf(o);
      if (!shown(f.when)) return [];
      const outer = ring(f.outer);
      const holes = (f.holes ?? []).map(ring);
      const material = f.skin ? (host.skin?.material ?? null) : f.material ? (get(f.material) as GlobalId | null) : null;
      const finish = f.skin ? host.skin?.finish : f.finish ? (get(f.finish) as GlobalId | null) : null;
      const base = { id: f.id, part: f.part ?? defaultPart(family.category), material, ...(finish ? { finish } : {}) };
      const make = (map: (p: Point2) => Point2): Profile => {
        const turnBack = (pts: readonly Point2[]) => {
          const l = pts.map(map) as LoopVertex[];
          return loopToProfile(loopArea(l) < 0 ? reverseLoop(l) : l);
        };
        const p: Profile = { ...turnBack(outer), ...(holes.length ? { holes: holes.map(turnBack) } : {}) };
        const bad = checkProfile(p)[0];
        if (bad) throw new ExprError(bad[1]);
        return p;
      };
      if (f.path) {
        // 길이가 0이 된 마디는 건너뛴다 (늘이는 길이를 0으로 준 손잡이)
        const points = f.path.map((p): Point3 => { const [x, y, z] = p.map(num) as [number, number, number]; return [...plan1(x, y), z + up]; })
          .filter((p, k, all) => !k || Math.hypot(...p.map((v, j) => v - all[k - 1]![j]!)) >= 0.01);
        const bad = checkPath3d({ points });
        if (bad) throw new ExprError(bad[1]);
        return [{ ...base, solid: { void: false, kind: 'sweep3d', path: { points }, profile: make((p) => [p[0] * hand, p[1]]) } }]; // 대칭하면 나아가는 쪽의 오른쪽도 바뀐다
      }
      const ends = [num(f.from), num(f.to)];
      const [lo, hi] = [Math.min(...ends), Math.max(...ends)];
      if (hi - lo < 0.01) throw new ExprError('밀어낸 길이가 0');
      if (f.plane === 'plan') return [{ ...base, solid: { void: false, profile: make((p) => plan1(p[0], p[1])), z0: lo + up, z1: hi + up } }];
      // 구멍 없는 사각형은 바닥에서 올린 상자와 같다 (형상 커널 없이 바로)
      if ('rect' in f.outer && !holes.length) {
        make((p) => p);
        const [[a0, z0], , [a1, z1]] = outer as [Point2, Point2, Point2];
        const box: Point2[] = f.plane === 'front' ? [[a0, lo], [a1, lo], [a1, hi], [a0, hi]] : [[lo, a0], [hi, a0], [hi, a1], [lo, a1]];
        const l = box.map(([x, y]) => plan1(x, y)) as LoopVertex[];
        return [{ ...base, solid: { void: false, profile: loopToProfile(loopArea(l) < 0 ? reverseLoop(l) : l), z0: z0 + up, z1: z1 + up } }];
      }
      if (f.plane === 'front') return [{ ...base, solid: { void: false, kind: 'extrude', profile: make((p) => [p[0] * hand, p[1] + up]), plane: { line: [o, [o[0] + host.x[0] * 1000, o[1] + host.x[1] * 1000]] }, z0: -hi, z1: -lo } }]; // 면의 법선이 실내 쪽
      return [{ ...base, solid: { void: false, kind: 'extrude', profile: make((p) => [p[0], p[1] + up]), plane: { line: [o, [o[0] + host.y[0] * 1000, o[1] + host.y[1] * 1000]] }, ...(hand > 0 ? { z0: lo, z1: hi } : { z0: -hi, z1: -lo }) } }];
    })),
  );
  const symbol = (family.symbol ?? []).flatMap((l, i) =>
    within(`평면 기호 ${i + 1}`, () => {
      if (!shown(l.when)) return [];
      const at = (p: readonly [Expr, Expr]) => plan(num(p[0]), num(p[1]));
      return [{ a: at(l.a), b: at(l.b), ...(l.mid ? { mid: at(l.mid) } : {}) }];
    }),
  );
  const nested = (family.nested ?? []).flatMap((n): NestedShape[] =>
    within(n.name, () => each(n.repeat, (d, turnAt): NestedShape[] => {
      if (!shown(n.when)) return [];
      const [x, y, z] = n.at.map((e, k) => num(e) + d[k]!) as [number, number, number];
      const over: Record<string, ParamValue> = {};
      for (const p of n.family.params) {
        const v = n.values && Object.hasOwn(n.values, p.key) ? n.values[p.key]! : undefined;
        if (v === undefined || p.formula) continue;
        const got = typeof v !== 'string' || p.dataType === 'text' ? v : p.dataType === 'material' || p.dataType === 'finish' ? get(v) : evaluate(v, look);
        if (!fitsType(p, got as ParamValue)) throw new ExprError(`${p.name}: 넘겨준 값이 자료형과 맞지 않음`);
        over[p.key] = got as ParamValue;
      }
      const handFlipped = hand < 0 !== !!n.handFlipped;
      const make = (frame: HostFrame) => buildFamily(n.family, over, { values: over, ...(handFlipped ? { handFlipped: true } : {}) }, frame);
      // 좌우를 뒤집은 것 안에서는 도는 쪽도 반대
      const angle = (n.angle === undefined ? 0 : num(n.angle)) * hand;
      const shape = make({ ...host, origin: plan(x, y), up: (host.up ?? 0) + z, ...(angle ? { x: rotated(host.x, angle), y: rotated(host.y, angle) } : {}) });
      return [{ item: n, turn: turnAt, at: [x * hand, y, z], angle, handFlipped, values: over, shape, local: () => make({ ...host, origin: [0, 0], x: [1, 0], y: [0, 1], up: 0 }) }];
    })),
  );
  return { width, height, get, voids, deep, own, nested, solids: [...own, ...nested.flatMap((n) => n.shape.solids.map((s) => ({ ...s, nest: n.item.id })))], symbol: [...symbol, ...nested.flatMap((n) => n.shape.symbol)] };
}

/** 따로 세는 안의 패밀리들. 자리는 바깥 것의 좌표로 더한 값, path = 안의 패밀리 id들(되풀이면 차례까지) */
export function sharedShapes(s: FamilyShape, at: readonly [number, number, number] = [0, 0, 0], path: readonly string[] = [], label = '', turn = 0): { readonly angle: number; readonly nested: NestedShape; readonly at: readonly [number, number, number]; readonly path: readonly string[]; readonly label: string; readonly shape: FamilyShape; readonly solids: readonly FamilySolid[] }[] {
  return s.nested.flatMap((n) => {
    const [dx, dy] = rotated([n.at[0], n.at[1]], turn);
    const here: [number, number, number] = [at[0] + dx, at[1] + dy, at[2] + n.at[2]];
    const angle = turn + n.angle;
    const ids = [...path, n.item.id, ...(n.turn ? [String(n.turn)] : [])];
    const name = `${label} - ${n.item.name}${n.item.repeat ? ` ${n.turn + 1}` : ''}`;
    const inside = sharedShapes(n.shape, here, ids, name, angle);
    if (!n.item.family.shared) return inside;
    const shape = n.local();
    return [{ angle, nested: n, at: here, path: ids, label: name, shape, solids: bodySolids(shape) }, ...inside];
  });
}

/** 이 부재의 몸으로 나갈 솔리드들: 자기 것과, 따로 세지 않는 안의 패밀리 것 */
export const bodySolids = (s: FamilyShape): FamilySolid[] => [...s.own, ...s.nested.filter((n) => !n.item.family.shared).flatMap((n) => bodySolids(n.shape))];

// ───────── 패밀리 안의 패밀리 ─────────
/** 패밀리를 몇 겹까지 넣을 수 있나 (자신 포함) */
export const MAX_NEST = 3;
export const nestDepth = (f: Pick<FamilyDef, 'nested'>): number => 1 + Math.max(0, ...(f.nested ?? []).map((n) => nestDepth(n.family)));
/** 처음 넣을 때 넘겨줄 값: 벽과의 보이드 여유는 0. 안에 든 창은 벽이 아니라 바깥 패밀리에 닿으므로 측면 마감과 틈 채움이 없다 */
export const nestValues = (f: Pick<Family, 'params'>): Record<string, Expr> => Object.fromEntries(f.params.filter((p) => ['gapCore', 'gapIn', 'gapOut'].includes(p.key) && p.dataType === 'length' && !p.formula).map((p) => [p.key, 0]));
/** 안 어딘가에 그 패밀리의 복사본이 있는가 */
export const nestsFamily = (f: Pick<FamilyDef, 'nested'>, ids: readonly (GlobalId | undefined)[]): boolean => (f.nested ?? []).some((n) => ids.includes(n.family.sourceId) || nestsFamily(n.family, ids));
/** 다른 패밀리에 넣을 복사본. 고른 유형의 값을 기본값으로 굳힌다 */
export function nestCopy(f: Family, type: Pick<ElementType, 'values'>): NestedFamily {
  const { params, forms, voids, symbol, nested, shared } = f;
  return {
    name: f.name, category: f.category, sourceId: f.sourceId ?? f.id, ...(shared ? { shared } : {}),
    params: params.map((p) => (p.scope === 'type' && type.values && Object.hasOwn(type.values, p.key) ? { ...p, value: type.values[p.key]! } : p)),
    forms, ...(voids ? { voids } : {}), ...(symbol ? { symbol } : {}), ...(nested ? { nested } : {}),
  };
}

// ───────── 문서의 문·창 ─────────
export interface WallOpening {
  /** 두께의 일부만 더 크게 뚫는 자리 */
  readonly deep: readonly { readonly part: FamilyVoid['part']; readonly region: Region; readonly z0: number; readonly z1: number }[];
  readonly id: GlobalId;
  /** 옆면을 막는 판들 (절대 높이). owner = 판을 갖는 벽 */
  readonly lining?: { readonly owner: GlobalId; readonly thickness: number; readonly material: GlobalId | null; readonly finish?: GlobalId; readonly boards: readonly { readonly region: Region; readonly z0: number; readonly z1: number }[] };
  /** 벽의 구분마다 뚫는 자리. 높이는 절대 높이. 그 밖의 구분은 구조처럼 */
  readonly cuts: Readonly<Record<BuiltinPart, { readonly region: Region; readonly z0: number; readonly z1: number }>>;
  /** 폭의 가운데 (벽의 시작점에서) */
  readonly s: number;
  /** 문·창의 폭 × 높이 */
  readonly z0: number;
  readonly z1: number;
  readonly width: number;
  readonly height: number;
}

/** 그 구분의 레이어를 뚫는 자리. 사용자가 만든 구분은 구조처럼 */
export const cutOf = (o: WallOpening, part: PartRole) => o.cuts[part as BuiltinPart] ?? o.cuts.structure;

/** 문서 하나의 문·창 형상과 벽마다의 개구부. 문서는 바뀌지 않는 값이라 한 번만 계산한다 */
export class Families {
  private static readonly cache = new WeakMap<ModelDoc, Families>();
  static of(q: ModelQuery, registry: ParameterRegistry): Families {
    let f = this.cache.get(q.doc);
    if (!f) this.cache.set(q.doc, (f = new Families(q, registry)));
    return f;
  }
  private readonly shapes = new Map<GlobalId, FamilyShape | FamilyError>();
  private readonly frames = new Map<GlobalId, HostFrame | null>();

  private constructor(
    private readonly q: ModelQuery,
    private readonly registry: ParameterRegistry,
  ) {}

  host(id: GlobalId): WallElement | undefined {
    const w = this.q.relatingOf('hosts', id)[0];
    const el = w ? this.q.get(w, 'element') : undefined;
    return isWall(el) ? el : undefined;
  }

  frame(el: FamilyElement): HostFrame | null {
    let f = this.frames.get(el.id);
    if (f === undefined) {
      const wall = this.host(el.id);
      this.frames.set(el.id, (f = isFloorFamily(el) ? floorFrame(el.recipe.at, el.recipe.angle) : wall ? hostFrame(this.q, this.registry, wall, el.recipe.at, !!el.recipe.faceFlipped) : el.recipe.free ? freeFrame(el.recipe) : null));
      if (f) this.frames.set(el.id, (f = { ...f, levelH: levelHeight(this.q, this.q.levelOf(el.id)?.id) }));
      const d = el.recipe.shift;
      if (f && d) this.frames.set(el.id, (f = { ...f, origin: [f.origin[0] + f.y[0] * d, f.origin[1] + f.y[1] * d], shift: d }));
    }
    return f;
  }

  /** local = 자기 좌표계로 (IFC). 그 밖에는 레벨 평면으로 */
  build(el: FamilyElement, local = false): FamilyShape {
    const type = this.q.typeOf(el.id);
    const family = type?.family && this.q.get(type.family, 'family');
    const frame = this.frame(el);
    if (!family) throw new FamilyError('유형의 패밀리가 없음');
    if (!frame) throw new FamilyError('붙은 벽이 없음');
    const at = local ? { ...frame, origin: [0, 0] as const, x: [1, 0] as const, y: [0, 1] as const } : frame;
    const s = buildFamily(family, type.values ?? {}, el.recipe, at);
    if (family.category !== 'opening') return s;
    // 구멍만 있는 개구부: 화면에서 고를 수 있게 빈 자리를 공기 덩어리로 둔다 (물량과 IFC 형상에는 없다)
    const p = (x: number, y: number): Point2 => [at.origin[0] + at.x[0] * x + at.y[0] * y, at.origin[1] + at.x[1] * x + at.y[1] * y];
    const w = s.width / 2;
    const l = [p(-w, at.wallIn), p(w, at.wallIn), p(w, at.wallOut), p(-w, at.wallOut)] as LoopVertex[];
    return { ...s, nested: [], own: [], solids: [{ id: el.id, part: 'none', material: null, finish: AIR, solid: { void: false, profile: loopToProfile(loopArea(l) < 0 ? reverseLoop(l) : l), z0: 0, z1: s.height } }] };
  }

  shape(el: FamilyElement): FamilyShape | null {
    let s = this.shapes.get(el.id);
    if (!s) {
      try {
        s = this.build(el);
      } catch (e) {
        if (!(e instanceof FamilyError)) throw e;
        s = e;
      }
      this.shapes.set(el.id, s);
    }
    return s instanceof FamilyError ? null : s;
  }

  /** 벽에 뚫린 자리들. 익스플로드한 벽은 어느 조각에 붙었든 조각마다 뚫린다 */
  openings(wall: GlobalId): WallOpening[] {
    const walls = [wall, ...WallJoins.of(this.q, this.registry).mates(wall).map((m) => m.id)];
    return walls.flatMap((w) => this.q.relatedOf('hosts', w)).flatMap((id): WallOpening[] => {
      const el = this.q.get(id, 'element');
      const s = isFamily(el) && this.shape(el);
      if (!s || !isFamily(el) || el.recipe.noCut || !this.q.levelOf(id)) return [];
      const f = this.frame(el)!;
      const pad = 10 + (f.radius ? s.width ** 2 / (4 * f.radius) : 0); // 휜 벽은 폭만큼 더 두껍다
      const at = (x: number, v: number): Point2 => { const y = v - (f.shift ?? 0); return [f.origin[0] + f.x[0] * x + f.y[0] * y, f.origin[1] + f.x[1] * x + f.y[1] * y]; };
      const z0 = this.q.baseZ(el, this.registry);
      // 옆면 막기: 다 막고 남는 크기가 개구부의 폭 × 높이. 벽을 판의 두께만큼 더 뚫는다
      const own = el.recipe.lining ? f.board : undefined;
      const g = own?.thickness ?? 0;
      const host = this.host(id);
      const foot = own && host && z0 > this.q.baseZ(host, this.registry) + 1 ? g : 0; // 벽 바닥에서 시작하면 아래는 막지 않는다
      const cut = ([x0_, a_, x1_, b_]: VoidRect, [x0, a, x1, b] = [x0_ - g, a_ - foot, x1_ + g, b_ + g]) => ({ region: regionOf({ outer: [at(x0, f.wallIn - pad), at(x1, f.wallIn - pad), at(x1, f.wallOut + pad), at(x0, f.wallOut + pad)] }), z0: z0 + a, z1: z0 + b });
      const [structure, interior, exterior] = [cut(s.voids.structure), cut(s.voids[f.swapped ? 'exterior' : 'interior']), cut(s.voids[f.swapped ? 'interior' : 'exterior'])];
      const rest = Object.fromEntries(PART_ROLES.map((p) => [p, structure])) as Record<BuiltinPart, typeof structure>; // 나머지 구분은 구조처럼
      const deep = s.deep.map((d) => {
        const [x0, a, x1, b] = d.rect;
        // 벽의 면까지 뚫는 것은 넉넉히 지나가게
        const [y0, y1] = [d.from <= f.wallIn + 0.01 ? f.wallIn - pad : d.from, d.to >= f.wallOut - 0.01 ? f.wallOut + pad : d.to];
        return { part: f.swapped && d.part !== 'structure' ? (d.part === 'interior' ? 'exterior' as const : 'interior' as const) : d.part, region: regionOf({ outer: [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)] }), z0: z0 + a, z1: z0 + b };
      });
      const slab = (x0: number, x1: number, a: number, b: number) => {
        const list = [regionOf({ outer: [at(x0, f.wallIn - (f.radius ? pad : 0)), at(x1, f.wallIn - (f.radius ? pad : 0)), at(x1, f.wallOut + (f.radius ? pad : 0)), at(x0, f.wallOut + (f.radius ? pad : 0))] })];
        // 휜 벽에서는 벽의 면을 따라 자른다
        const cutBy = f.radius ? walls.flatMap((x) => { const e = this.q.get(x, 'element'); const p = isWall(e) && wallPlan(e, this.q, this.registry); const band = p && wallBand(p, 0, wallWidth(p.layers)); return band ? [regionOf(band)] : []; }) : null;
        return (cutBy ? intersect(list, unite(cutBy)) : list).map((region) => ({ region, z0: z0 + a, z1: z0 + b }));
      };
      const [w, h] = [s.width / 2, s.height];
      const lining = own && { lining: { owner: own.wall, thickness: g, material: own.material, ...(own.finish ? { finish: own.finish } : {}), boards: [...slab(-w - g, -w, -foot, h + g), ...slab(w, w + g, -foot, h + g), ...slab(-w, w, h, h + g), ...(foot ? slab(-w, w, -g, 0) : [])] } };
      return [{ id, deep, ...lining, cuts: { ...rest, structure, interior, exterior }, s: f.s, z0, z1: z0 + s.height, width: s.width, height: s.height }];
    });
  }
}

/** 벽면에서 문·창들이 차지하는 넓이. 겹친 자리(창의 비워 둔 자리에 놓은 문)는 한 번만 센다. z = 벽의 아래와 위 */
export function openingsArea(list: readonly WallOpening[], [lo, hi]: readonly [number, number]): number {
  const rects = list.map((o) => ({ x0: o.s - o.width / 2, x1: o.s + o.width / 2, z0: Math.max(lo, o.z0), z1: Math.min(hi, o.z1) })).filter((r) => r.z1 > r.z0);
  const zs = [...new Set(rects.flatMap((r) => [r.z0, r.z1]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 1; i < zs.length; i++) {
    const [a, b] = [zs[i - 1]!, zs[i]!];
    let end = -Infinity;
    for (const r of rects.filter((r) => r.z0 <= a && r.z1 >= b).sort((p, q) => p.x0 - q.x0)) {
      area += Math.max(0, r.x1 - Math.max(end, r.x0)) * (b - a);
      end = Math.max(end, r.x1);
    }
  }
  return area;
}

// ───────── 검사 ─────────
/** 패밀리 정의의 문제. 없으면 null */
export function familyProblem(f: Omit<FamilyDef, 'nested'> & { readonly nested?: readonly (Omit<FamilyNested, 'id'> & { readonly id?: GlobalId })[] }, level = 1): string | null {
  const keys = new Set<string>();
  const names = new Set<string>();
  for (const p of f.params) {
    if (!NAME.test(p.key) || RESERVED.includes(p.key) || (HOST_KEYS as readonly string[]).includes(p.key)) return `수식에서 쓸 수 없는 이름: ${p.key}`;
    if (keys.has(p.key)) return `같은 수식 이름의 파라미터가 있음: ${p.key}`;
    if (!p.name.trim()) return '파라미터 이름이 비어 있음';
    if (names.has(p.name)) return `같은 이름의 파라미터가 있음: ${p.name}`;
    keys.add(p.key);
    names.add(p.name);
    if (!fitsType(p, p.value)) return `${p.name}: 값이 자료형과 맞지 않음`;
    if (p.formula && (p.dataType === 'material' || p.dataType === 'finish')) return `${p.name}: 재료와 마감색에는 수식을 쓸 수 없음`;
  }
  for (const k of SIZE_KEYS) if (f.params.find((p) => p.key === k)?.dataType !== 'length') return `길이 파라미터 ${k}가 있어야 함`;
  const ids = new Set<string>();
  for (const x of f.forms) {
    if (ids.has(x.id)) return `형상 id가 겹침: ${x.id}`;
    ids.add(x.id);
    if (!x.name.trim()) return '형상 이름이 비어 있음';
    if (x.material && f.params.find((p) => p.key === x.material)?.dataType !== 'material') return `${x.name}: 없는 재료 파라미터: ${x.material}`;
    if (x.finish && f.params.find((p) => p.key === x.finish)?.dataType !== 'finish') return `${x.name}: 없는 마감색 파라미터: ${x.finish}`;
  }
  if (f.category === 'opening' && f.forms.length) return '개구부 패밀리에는 형상을 둘 수 없음';
  // 꺼져 있는 형상의 수식도 읽을 수 있어야 한다
  const known = (e: Expr | undefined, label: string): string | null => {
    if (typeof e !== 'string') return null;
    try {
      const bad = namesIn(e).find((n) => !keys.has(n) && !(HOST_KEYS as readonly string[]).includes(n) && !(SOFT_KEYS as readonly string[]).includes(n));
      return bad ? `${label}: 없는 파라미터: ${bad}` : null;
    } catch (x) {
      return `${label}: ${(x as Error).message}`;
    }
  };
  const ringExprs = (r: FamilyRing): Expr[] => ('rect' in r ? [...r.rect] : r.points.flatMap((p) => ('repeat' in p ? [p.repeat, ...p.points.flat()] : [...p])));
  const repeatExprs = (r?: FamilyRepeat): Expr[] => (r ? [r.count, ...(r.step ?? [])] : []);
  for (const x of f.forms) if (x.path && x.path.length < 2) return `${x.name}: 경로의 점이 2개 미만`;
  if (onFloor(f.category) && f.voids?.length) return '바닥 위에 놓는 패밀리에는 보이드를 둘 수 없음';
  for (const p of f.params) if (p.formula) { const m = known(p.formula, p.name); if (m) return m; }
  for (const x of f.forms) for (const e of [x.from, x.to, x.when, ...ringExprs(x.outer), ...(x.holes ?? []).flatMap(ringExprs), ...(x.path ?? []).flat(), ...repeatExprs(x.repeat)]) { const m = known(e, x.name); if (m) return m; }
  if (new Set(f.voids?.map((v) => v.part)).size !== (f.voids?.length ?? 0)) return '같은 구분의 보이드가 둘 있음';
  for (const v of f.voids ?? []) for (const e of [...v.rect, ...(v.deep ?? []).flatMap((d) => [...d.rect, d.from, d.to, d.when])]) { const m = known(e, VOID_NAMES[v.part]); if (m) return m; }
  for (const [i, l] of (f.symbol ?? []).entries()) for (const e of [...l.a, ...l.b, ...(l.mid ?? []), l.when]) { const m = known(e, `평면 기호 ${i + 1}`); if (m) return m; }
  if (f.nested?.length && f.category === 'opening') return '개구부 패밀리에는 다른 패밀리를 넣을 수 없음';
  const nestedNames = new Set<string>();
  for (const n of f.nested ?? []) {
    if (level >= MAX_NEST) return `패밀리는 ${MAX_NEST}겹까지만 넣을 수 있음: ${n.name}`;
    if (!n.name.trim()) return '안에 든 패밀리의 이름이 비어 있음';
    if (nestedNames.has(n.name)) return `안에 든 패밀리의 이름이 겹침: ${n.name}`;
    nestedNames.add(n.name);
    if (n.family.category === 'opening') return `개구부는 다른 패밀리 안에 넣을 수 없음: ${n.name}`;
    if (onFloor(f.category) && !onFloor(n.family.category)) return `벽에 붙는 패밀리는 바닥 위에 놓는 패밀리에 넣을 수 없음: ${n.name}`;
    const bad = familyProblem(n.family, level + 1);
    if (bad) return `${n.name}: ${bad}`;
    if (n.angle !== undefined && !onFloor(n.family.category)) return `문·창은 돌려 넣을 수 없음: ${n.name}`;
    for (const e of [...n.at, n.angle, n.when, ...repeatExprs(n.repeat)]) { const m = known(e, n.name); if (m) return m; }
    for (const [key, v] of Object.entries(n.values ?? {})) {
      const p = n.family.params.find((x) => x.key === key);
      if (!p || p.formula) return `${n.name}: 값을 넘길 수 없는 파라미터: ${key}`;
      if (p.dataType === 'material' || p.dataType === 'finish') {
        if (f.params.find((x) => x.key === v)?.dataType !== p.dataType) return `${n.name} ${p.name}: 없는 ${p.dataType === 'material' ? '재료' : '마감색'} 파라미터: ${String(v)}`;
      } else if (p.dataType === 'text') { if (typeof v !== 'string') return `${n.name} ${p.name}: 문자가 아님`; }
      else if (typeof v === 'string') { const m = known(v, `${n.name} ${p.name}`); if (m) return m; }
      else if (!fitsType(p, v)) return `${n.name} ${p.name}: 값이 자료형과 맞지 않음`;
    }
  }
  return null;
}

/** 값 묶음의 문제: 모르는 이름, 범위(유형·인스턴스), 자료형, 수식이 정하는 값 */
export function valuesProblem(f: Pick<Family, 'params'>, values: FamilyValues, scope: 'type' | 'instance'): string | null {
  for (const [k, v] of Object.entries(values)) {
    const p = f.params.find((x) => x.key === k);
    if (!p || p.scope !== scope) return `${scope === 'type' ? '유형' : '인스턴스'} 파라미터가 아님: ${k}`;
    if (p.formula) return `${p.name}: 수식으로 정해지는 값`;
    if (!fitsType(p, v)) return `${p.name}: 값이 자료형과 맞지 않음`;
  }
  return null;
}

/** 정의가 바뀐 뒤 남길 수 있는 값만 */
export const keepValues = (f: Pick<Family, 'params'>, values: FamilyValues | undefined, scope: 'type' | 'instance'): FamilyValues =>
  Object.fromEntries(Object.entries(values ?? {}).filter(([k, v]) => !valuesProblem(f, { [k]: v }, scope)));

/** 패밀리와 유형이 가리키는 재료들, 마감색들 */
type WithRefs = Pick<FamilyDef, 'params'> & { readonly nested?: readonly { readonly family: WithRefs }[] };
export const familyMaterials = (f: WithRefs, values: FamilyValues = {}): GlobalId[] => refs(f, values, 'material');
export const familyFinishes = (f: WithRefs, values: FamilyValues = {}): GlobalId[] => refs(f, values, 'finish');
const refs = (f: WithRefs, values: FamilyValues, dataType: 'material' | 'finish'): GlobalId[] => [
  ...f.params.filter((p) => p.dataType === dataType).flatMap((p) => [p.value, values[p.key]]).filter((v): v is GlobalId => typeof v === 'string'),
  ...(f.nested ?? []).flatMap((n) => refs(n.family, {}, dataType)),
];

// ───────── 처음 들어 있는 패밀리 (치수는 루시가 정한 기본값) ─────────
type PresetMaterial = 'PVC 창틀' | '유리' | '목재' | '철재' | '석고보드' | '단열재';
interface FamilyPreset {
  readonly name: string;
  readonly category: FamilyCategory;
  /** 재료 파라미터의 값은 재료 이름 */
  readonly params: readonly FamilyParam[];
  readonly forms: readonly Omit<FamilyForm, 'id'>[];
  readonly symbol?: readonly FamilyLine[];
  readonly voids?: readonly FamilyVoid[];
  readonly shared?: true;
  /** 안에 넣는 기본 패밀리 */
  readonly nested?: readonly PresetNested[];
  readonly types: readonly { readonly name: string; readonly values: FamilyValues }[];
}
const len = (key: string, name: string, value: number, more: Partial<FamilyParam> = {}): FamilyParam => ({ key, name, dataType: 'length', scope: 'type', value, ...more });
const mat = (key: string, name: string, value: PresetMaterial): FamilyParam => ({ key, name, dataType: 'material', scope: 'type', value });
const fin = (key: string, name: string): FamilyParam => ({ key, name, dataType: 'finish', scope: 'type', value: null });
const WINDOW_PARAMS = (w: number, h: number): FamilyParam[] => [
  len('W', '폭', w), len('H', '높이', h),
  len('frame', '틀 폭', 60), len('depth', '틀 깊이', 100), // 창틀의 가운데를 구조의 바깥선에: 절반이 밖으로 나온다 (콜리, 열교). 바깥에 마감이 없거나 양쪽이 내부마감인 벽은 구조의 가운데
  len('posOut', '틀 위치 (구조 바깥선에서)', 0), len('pos', '틀 위치', 0, { formula: 'if(jointOut < wallOut, coreOut, 0) + posOut' }), len('glassT', '유리 두께', 24),
  { key: 'sill', name: '외부 창대', dataType: 'boolean', scope: 'type', value: true }, len('sillOut', '창대 내밀기', 20),
  mat('frameMat', '창틀 재료', 'PVC 창틀'), fin('frameFin', '창틀 마감색'), mat('glassMat', '유리 재료', '유리'), mat('sillMat', '창대 재료', '철재'),
];
const OLD_SILL: Omit<FamilyForm, 'id'> = { name: '외부 창대', plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 20] }, from: 'pos + depth/2', to: 'wallOut + sillOut', material: 'sillMat', when: 'sill and wallOut + sillOut > pos + depth/2' };
/** 양쪽이 모두 내부마감인 벽, 모두 외부마감인 벽 */
const ALL_IN = 'jointIn >= wallOut';
const ALL_OUT = 'jointOut <= wallIn';
/** 예전 모양: 외부 측면 마감의 밑판이 창대를 겸하고, 더 내민 만큼만 이었다 */
const LINED = 'lineOut and gapOut > 0';
const JOINED_SILL: Omit<FamilyForm, 'id'> = {
  ...OLD_SILL,
  outer: { rect: [`-W/2 - if(${LINED}, gapOut, 0)`, `if(${LINED}, -gapOut, 0)`, `W/2 + if(${LINED}, gapOut, 0)`, `if(${LINED}, 0, 20)`] },
  from: `if(${LINED}, wallOut + lipOut, frameOut)`, when: `sill and if(${LINED}, not (${ALL_IN}) and sillOut > lipOut and wallOut + lipOut > frameOut, wallOut + sillOut > frameOut)`,
};
const OLD_LINING: Omit<FamilyForm, 'id'> = {
  name: '외부 측면 마감', plane: 'front', outer: { rect: ['-W/2 - gapOut', '-gapOut', 'W/2 + gapOut', 'H + gapOut'] }, holes: [{ rect: ['-W/2 - 0', '-0', 'W/2 + 0', 'H + 0'] }],
  from: 'frameOut', to: 'wallOut + lipOut', material: 'lineOutMat', finish: 'lineOutFin', part: 'exterior', when: `lineOut and not (${ALL_IN}) and gapOut > 0 and wallOut + lipOut > frameOut`,
};

// ── 보이드 셋과 측면 마감 (콜리, 결정사항 2026-12-27) ──
/** 구조·내부·외부 보이드가 문·창틀의 바깥 치수보다 큰 만큼 (mm) */
const GAPS: Readonly<Partial<Record<FamilyCategory, readonly [number, number, number]>>> = { window: [30, 20, 10], door: [30, 0, 0] };
const around = (g: string, bottom: boolean): readonly [Expr, Expr, Expr, Expr] => [`-W/2 - ${g}`, bottom ? `-${g}` : 0, `W/2 + ${g}`, `H + ${g}`];
/** g0만큼 큰 네모와 g1만큼 큰 네모 사이의 테두리. 문은 아래가 없다 */
const rim = (g0: string, g1: string, bottom: boolean): Pick<FamilyForm, 'plane' | 'outer' | 'holes'> =>
  bottom
    ? { plane: 'front', outer: { rect: around(g1, true) }, holes: [{ rect: around(g0, true) }] }
    : { plane: 'front', outer: { points: [[`-W/2 - ${g1}`, 0], [`-W/2 - ${g0}`, 0], [`-W/2 - ${g0}`, `H + ${g0}`], [`W/2 + ${g0}`, `H + ${g0}`], [`W/2 + ${g0}`, 0], [`W/2 + ${g1}`, 0], [`W/2 + ${g1}`, `H + ${g1}`], [`-W/2 - ${g1}`, `H + ${g1}`]] } };

/** 보이드 셋, 측면 마감, 구조와의 틈 채움을 더한 패밀리. 이미 있는 파라미터와 형상은 그대로 */
export function withVoids<F extends Pick<Family, 'params' | 'voids'> & { readonly category: FamilyCategory; readonly forms: readonly (Omit<FamilyForm, 'id'> & { id?: GlobalId })[] }>(f: F, materialOf: (name: string) => GlobalId | null): F {
  const [core, int, ext] = GAPS[f.category] ?? [0, 0, 0];
  const win = f.category === 'window';
  const bool = (key: string, name: string): FamilyParam => ({ key, name, dataType: 'boolean', scope: 'type', value: win });
  const m = (key: string, name: string, value: PresetMaterial): FamilyParam => ({ ...mat(key, name, value), value: materialOf(value) });
  const same = (x: object, y: object) => JSON.stringify(x) === JSON.stringify(y);
  const own = new Set(f.params.map((p) => p.key));
  const names = new Set(f.params.map((p) => p.name));
  const has = (key: string) => own.has(key);
  // 창틀의 두 면. 틀 깊이가 없는 패밀리는 창이면 100, 문이면 벽 전체로 본다
  const faces = has('depth') && (win || has('pos')) ? [`${has('pos') ? 'pos' : '0'} - depth/2`, `${has('pos') ? 'pos' : '0'} + depth/2`] : win ? ['-50', '50'] : ['wallIn', 'wallOut'];
  const params = [
    len('gapCore', '구조 보이드 여유', core), len('gapIn', '내부 보이드 여유', int), len('gapOut', '외부 보이드 여유', ext),
    bool('lineIn', '내부 측면 마감'), bool('lineOut', '외부 측면 마감'),
    m('lineInMat', '내부 측면 재료', '석고보드'), fin('lineInFin', '내부 측면 마감색'), m('lineOutMat', '외부 측면 재료', '철재'), fin('lineOutFin', '외부 측면 마감색'), m('fillMat', '틈 채움 재료', '단열재'),
    len('lipOut', '외부 측면 마감 내밀기', 20),
    len('frameIn', '틀의 안쪽 면', 0, { formula: faces[0] }), len('frameOut', '틀의 바깥 면', 0, { formula: faces[1] }),
  ].filter((p) => !own.has(p.key)).map((p) => (names.has(p.name) ? { ...p, name: `${p.name} (${p.key})` } : p));
  // 벽의 두께를 셋으로: 내부마감 자리 | 구조 자리 | 외부마감 자리. 자리마다 뚫린 크기(여유)가 다르다
  const [zIn, zOut] = ['if(hasCore, coreIn, jointIn)', 'if(hasCore, coreOut, jointOut)'];
  const [gIn, gOut] = [`if(${ALL_OUT}, gapOut, gapIn)`, `if(${ALL_IN}, gapIn, gapOut)`];
  const lining = (name: string, side: 'In' | 'Out', g: string, from: string, to: string, when: string): Omit<FamilyForm, 'id'> => ({
    name, ...rim('0', g, win), from, to, material: `line${side}Mat`, finish: `line${side}Fin`, part: side === 'In' ? 'interior' : 'exterior', when: `line${side} and ${when} and ${g} > 0 and ${to} > ${from}`,
  });
  // 측면 마감은 창틀의 면에서 멈추고, 창틀의 옆면은 깊이만큼 단열재가 감싼다. 측면 마감 뒤와 구조 사이는 비운다 (콜리의 스케치)
  const fill = (name: string, g: string, from: string, to: string, part: PartRole, when = ''): Omit<FamilyForm, 'id'> => ({ name, ...rim('0', g, win), from, to, material: 'fillMat', part, when: `${when}${g} > 0 and ${to} > ${from}` });
  const forms: Omit<FamilyForm, 'id'>[] = [
    lining('내부 측면 마감', 'In', 'gapIn', 'wallIn', `min(frameIn, ${zOut})`, `not (${ALL_OUT})`),
    lining('내부 측면 마감 (외부마감 자리)', 'In', `min(gapIn, ${gOut})`, zOut, 'min(frameIn, wallOut)', `not (${ALL_OUT})`),
    lining('내부 측면 마감 (반대쪽)', 'In', 'gapIn', 'frameOut', 'wallOut', ALL_IN),
    lining('외부 측면 마감', 'Out', 'gapOut', 'frameOut', 'wallOut + lipOut', `not (${ALL_IN})`),
    lining('외부 측면 마감 (반대쪽)', 'Out', 'gapOut', 'wallIn', 'frameIn', ALL_OUT),
    fill('틈 채움 (구조)', 'gapCore', `max(frameIn, coreIn)`, `min(frameOut, coreOut)`, 'exterior', 'hasCore and '),
    fill('틈 채움 (내부마감)', gIn, 'max(frameIn, wallIn)', `min(frameOut, ${zIn})`, 'interior'),
    fill('틈 채움 (외부마감)', gOut, `max(frameIn, ${zOut})`, 'min(frameOut, wallOut)', 'exterior'),
  ];
  return withReveal({
    ...f,
    params: [...f.params, ...params],
    forms: [
      ...f.forms.map((x) => {
        const { id, ...rest } = x;
        return same(rest, OLD_SILL) ? { ...(id ? { id } : {}), ...JOINED_SILL } : x;
      }),
      ...forms.filter((x) => !f.forms.some((y) => y.name === x.name)),
    ],
    voids: has('wrapOut') && f.voids ? f.voids : ([['structure', 'gapCore'], ['interior', 'gapIn'], ['exterior', 'gapOut']] as const).map(([part, g]) => ({ part, rect: around(g, win) })),
  });
}

// ── 바깥 측면: 판으로 두르기와 벽의 겉 마감이 감아 들어오기 (콜리, 결정사항 2026-12-28 (2)) ──
const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x);
const alike = (x: object, y: object) => JSON.stringify(sorted(x)) === JSON.stringify(sorted(y));
type Revealed = Pick<Family, 'params' | 'voids'> & { readonly category: FamilyCategory; readonly forms: readonly (Omit<FamilyForm, 'id'> & { id?: GlobalId })[] };
const bareForm = <T extends { id?: GlobalId }>({ id: _i, ...x }: T) => x;
const OUT_SIDE = '외부 측면 마감';
/** 문의 외부 측면 마감 (아래가 없다) */
const DOOR_LINING = (({ holes: _h, ...x }) => ({ ...x, ...rim('0', 'gapOut', false) }))(OLD_LINING) as Omit<FamilyForm, 'id'>;

/** 바깥 측면의 구조를 새것으로 바꿀 수 있는 패밀리인가: 보이드가 셋이고 바깥 측면을 고치지 않은 창과 문 */
export const canWrap = (f: Revealed): boolean => {
  if ((f.category !== 'window' && f.category !== 'door') || f.params.some((p) => p.key === 'wrapOut')) return false;
  const win = f.category === 'window';
  const side = f.forms.find((x) => x.name === OUT_SIDE);
  const sill = f.forms.find((x) => x.name === '외부 창대');
  const out = f.voids?.find((v) => v.part === 'exterior');
  return !!side && alike(bareForm(side), win ? OLD_LINING : DOOR_LINING) && !!out && alike(out, { part: 'exterior', rect: around('gapOut', win) }) && (!sill || alike(bareForm(sill), JOINED_SILL))
    && ['gapCore', 'lineOut', 'lipOut', 'frameOut', 'lineOutMat', 'lineOutFin'].every((k) => f.params.some((p) => p.key === k));
};

/** 바깥 측면을 네 가지로 고를 수 있게: 판, 판 + 창대, 겉 마감이 감아 들어오기, 감아 들어오기 + 창대. 창대는 재료·마감색·내밀기를 따로 갖는다 */
export function withReveal<F extends Revealed>(f: F): F {
  if (!canWrap(f)) return f;
  const win = f.category === 'window';
  const has = (key: string) => f.params.some((p) => p.key === key);
  const hasSill = win && f.forms.some((x) => x.name === '외부 창대');
  const S = hasSill ? 'sill' : 'false';
  const zOut = 'if(hasCore, coreOut, jointOut)';
  const BACK = 'wallOut - skin';
  const names = new Set(f.params.map((p) => p.name));
  const params = [
    { key: 'wrapOut', name: '외부마감 감아 들이기', dataType: 'boolean' as const, scope: 'type' as const, value: false },
    len('wrapT', '감아 들이는 두께 (0 = 벽 마감과 같게)', 0),
    { key: 'wrapOn', name: '감아 들이기 적용', dataType: 'boolean' as const, scope: 'type' as const, value: false, formula: `wrapOut and skin > 0 and not (${ALL_IN}) and not (${ALL_OUT})` },
    len('wrapW', '감아 들인 두께', 0, { formula: 'if(wrapT > 0, wrapT, skin)' }),
    ...(hasSill && !has('sillFin') ? [fin('sillFin', '창대 마감색')] : []),
  ].map((p) => (names.has(p.name) ? { ...p, name: `${p.name} (${p.key})` } : p));
  /** 창대나 바닥 위에서 시작하는 ㄷ자. b = 폭 × 높이의 아래로 내려가는 만큼 */
  const jambs = (g: string, b: Expr): Pick<FamilyForm, 'plane' | 'outer'> => ({ plane: 'front', outer: { points: [[`-W/2 - ${g}`, b], ['-W/2', b], ['-W/2', 'H'], ['W/2', 'H'], ['W/2', b], [`W/2 + ${g}`, b], [`W/2 + ${g}`, `H + ${g}`], [`-W/2 - ${g}`, `H + ${g}`]] } });
  const ringed = (g: string): Pick<FamilyForm, 'plane' | 'outer' | 'holes'> => ({ plane: 'front', outer: { rect: around(g, true) }, holes: [{ rect: ['-W/2', 0, 'W/2', 'H'] }] });
  const plate = { from: 'frameOut', to: 'wallOut + lipOut', material: 'lineOutMat', finish: 'lineOutFin', part: 'exterior' } as const;
  const plated = `lineOut and not wrapOn and not (${ALL_IN}) and gapOut > 0 and wallOut + lipOut > frameOut`;
  const wrap = (name: string, shape: Pick<FamilyForm, 'plane' | 'outer' | 'holes'>, from: string, to: string, more = ''): Omit<FamilyForm, 'id'> => ({ name, ...shape, from, to, skin: true, part: 'exterior', when: `wrapOn${more} and ${to} > ${from}` });
  const [near, core] = [`max(frameOut, ${zOut})`, 'min(wrapW, gapCore)'];
  const [WRAP, IN_CORE] = ['외부마감 감아 들이기', '외부마감 감아 들이기 (구조 자리)'];
  const forms: Omit<FamilyForm, 'id'>[] = win
    ? [
      { name: OUT_SIDE, ...ringed('gapOut'), ...plate, when: hasSill ? `not sill and ${plated}` : plated },
      wrap(WRAP, ringed('wrapW'), near, BACK, hasSill ? ' and not sill' : ''),
      wrap(IN_CORE, ringed(core), 'frameOut', zOut, `${hasSill ? ' and not sill' : ''} and gapCore > 0`),
      ...(hasSill ? [
        { name: `${OUT_SIDE} (양옆과 위)`, ...jambs('gapOut', 0), ...plate, when: `sill and ${plated}` },
        wrap(`${WRAP} (양옆과 위)`, jambs('wrapW', '-gapOut'), near, BACK, ' and sill'),
        wrap(`${IN_CORE} (양옆과 위)`, jambs(core, '-gapOut'), 'frameOut', zOut, ' and sill and gapCore > 0'),
      ] : []),
    ]
    : [
      { name: OUT_SIDE, ...jambs('gapOut', 0), ...plate, when: plated },
      wrap(WRAP, jambs('wrapW', 0), near, BACK),
      wrap(IN_CORE, jambs(core, 0), 'frameOut', zOut, ' and gapCore > 0'),
    ];
  // 창대: 판을 둘렀거나 감아 들였으면 창틀 밑으로, 아니면 예전처럼 창틀 앞에
  const BELOW = 'gapOut > 0 and (lineOut or wrapOn)';
  const sill: Omit<FamilyForm, 'id'> = {
    ...OLD_SILL, finish: 'sillFin', from: 'frameOut',
    outer: { rect: [`-W/2 - if(${BELOW} and not wrapOn, gapOut, 0)`, `if(${BELOW}, -gapOut, 0)`, `W/2 + if(${BELOW} and not wrapOn, gapOut, 0)`, `if(${BELOW}, 0, 20)`] },
    when: `sill and not (lineOut and ${ALL_IN}) and wallOut + sillOut > frameOut`,
  };
  // 감아 들이면 겉 마감은 창틀에 바짝, 그 뒤의 레이어는 감아 들인 두께만큼 물러난다
  const low = win ? (hasSill ? `if(sill, gapOut, wrapW)` : 'wrapW') : '';
  const exterior: FamilyVoid = {
    part: 'exterior',
    rect: ['-W/2 - if(wrapOn, 0, gapOut)', win ? (hasSill ? '-if(wrapOn and not sill, 0, gapOut)' : '-if(wrapOn, 0, gapOut)') : 0, 'W/2 + if(wrapOn, 0, gapOut)', 'H + if(wrapOn, 0, gapOut)'],
    deep: [
      { rect: around('gapOut', win), from: zOut, to: 'min(frameOut, wallOut)', when: 'wrapOn' },
      { rect: ['-W/2 - wrapW', win ? `-${low}` : 0, 'W/2 + wrapW', 'H + wrapW'], from: near, to: BACK, when: 'wrapOn' },
    ],
  };
  return {
    ...f,
    params: [...f.params, ...params],
    forms: f.forms.flatMap((x) => {
      const id = x.id ? { id: x.id } : {};
      if (x.name === OUT_SIDE) return forms.map((y, i) => ({ ...(i ? {} : id), ...y }));
      return x.name === '외부 창대' ? [{ ...id, ...sill }] : [x];
    }),
    voids: f.voids!.map((v) => (v.part === 'exterior' ? exterior : v)),
  };
}
const glass = (name: string, rect: readonly [Expr, Expr, Expr, Expr]): Omit<FamilyForm, 'id'> => ({ name, plane: 'front', outer: { rect }, from: 'pos - glassT/2', to: 'pos + glassT/2', material: 'glassMat' });
const size = (w: number, h: number) => ({ name: `${w} × ${h}`, values: { W: w, H: h } });

const count = (key: string, name: string, value: number, more: Partial<FamilyParam> = {}): FamilyParam => ({ key, name, dataType: 'number', scope: 'type', value, ...more });
const board = (rect: readonly [Expr, Expr, Expr, Expr], from: Expr, to: Expr) => ({ plane: 'front', outer: { rect }, from, to, material: 'boardMat', finish: 'boardFin' }) as const;
/** 책장의 선반: i를 세로 칸부터 센다. 몇 째 가로 칸의 왼쪽 판, 몇 째 선반의 높이 */
const COL = '-W/2 + floor(i / (rows + 1)) * pitch';
const SHELF = 'base + (i - (rows + 1) * floor(i / (rows + 1))) * rise';
const FRAME = { material: 'frameMat', finish: 'frameFin' } as const;
/** 난간의 손잡이 밑면과 아래 가로대 윗면 (기울면 수직으로 잰 두께가 늘어난다) */
const UNDER_RAIL = '(H - railT/2 - railT/2*sqrt(1 + slope*slope))';
const OVER_LOW = '(low + lowT/2 + lowT/2*sqrt(1 + slope*slope))';

/** 새로 만드는 패밀리의 처음 내용: 상자 하나 */
export function seedFamily(category: FloorCategory, name: string, material: GlobalId | null, newId: () => GlobalId): [Family, ElementType] {
  const family: Family = {
    kind: 'family', id: newId(), name, category,
    params: [len('W', '폭', 600), len('H', '높이', 750), len('D', '깊이', 600), { ...mat('mainMat', '재료', '목재'), value: material }],
    forms: [{ id: newId(), name: '몸체', plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 'H'] }, from: '-D/2', to: 'D/2', material: 'mainMat' }],
  };
  return [family, { kind: 'type', ifcClass: `${CLASS_OF[category]}Type`, id: newId(), name: '600 × 750', family: family.id, values: { W: 600, H: 750 }, params: {} }];
}

export const FAMILY_PRESETS: readonly FamilyPreset[] = [
  {
    name: '고정창', category: 'window', params: WINDOW_PARAMS(1200, 1500),
    forms: [
      { name: '창틀', plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 'H'] }, holes: [{ rect: ['-W/2 + frame', 'frame', 'W/2 - frame', 'H - frame'] }], from: 'pos - depth/2', to: 'pos + depth/2', material: 'frameMat', finish: 'frameFin' },
      glass('유리', ['-W/2 + frame', 'frame', 'W/2 - frame', 'H - frame']), OLD_SILL,
    ],
    types: [size(1200, 1500), size(600, 600), size(1800, 1500)],
  },
  {
    name: '두 칸 창', category: 'window', params: [...WINDOW_PARAMS(1800, 1500), len('split', '왼쪽 칸 폭', 600)],
    forms: [
      {
        name: '창틀', plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 'H'] }, from: 'pos - depth/2', to: 'pos + depth/2', material: 'frameMat', finish: 'frameFin',
        holes: [{ rect: ['-W/2 + frame', 'frame', '-W/2 + split - frame/2', 'H - frame'] }, { rect: ['-W/2 + split + frame/2', 'frame', 'W/2 - frame', 'H - frame'] }],
      },
      glass('왼쪽 유리', ['-W/2 + frame', 'frame', '-W/2 + split - frame/2', 'H - frame']),
      glass('오른쪽 유리', ['-W/2 + split + frame/2', 'frame', 'W/2 - frame', 'H - frame']), OLD_SILL,
    ],
    types: [size(1800, 1500), size(2400, 2100)],
  },
  {
    name: '외여닫이문', category: 'door',
    params: [
      len('W', '폭', 900), len('H', '높이', 2100), len('frame', '문틀 폭', 40), len('depth', '문틀 깊이', 0, { formula: 'wallOut - wallIn' }), len('leaf', '문짝 두께', 40),
      { key: 'swing', name: '열린 모습 (평면)', dataType: 'boolean', scope: 'instance', value: true },
      mat('frameMat', '문틀 재료', '목재'), fin('frameFin', '문틀 마감색'), mat('leafMat', '문짝 재료', '목재'), fin('leafFin', '문짝 마감색'),
    ],
    forms: [
      { name: '문틀', plane: 'front', outer: { points: [['-W/2', 0], ['-W/2 + frame', 0], ['-W/2 + frame', 'H - frame'], ['W/2 - frame', 'H - frame'], ['W/2 - frame', 0], ['W/2', 0], ['W/2', 'H'], ['-W/2', 'H']] }, from: 'wallIn', to: 'wallIn + depth', material: 'frameMat', finish: 'frameFin' },
      { name: '문짝', plane: 'front', outer: { rect: ['-W/2 + frame', 5, 'W/2 - frame', 'H - frame'] }, from: 'wallIn', to: 'wallIn + leaf', material: 'leafMat', finish: 'leafFin' },
    ],
    // 문은 실내로, 실내에서 볼 때 왼쪽에 경첩
    symbol: [
      { a: ['-W/2 + frame', 'wallIn'], b: ['-W/2 + frame', 'wallIn - (W - 2*frame)'], when: 'swing' },
      { a: ['-W/2 + frame', 'wallIn - (W - 2*frame)'], b: ['W/2 - frame', 'wallIn'], mid: ['-W/2 + frame + (W - 2*frame)*sqrt(0.5)', 'wallIn - (W - 2*frame)*sqrt(0.5)'], when: 'swing' },
    ],
    types: [size(900, 2100), size(800, 2100), size(1000, 2100)],
  },
  FOLDING_DOOR,
  {
    // 원점 = 바닥 가운데, 앞 = −y. 세로판 사이마다 선반·뒤판·걸레받이가 따로 들어간다 (겹치지 않게)
    name: '책장', category: 'furniture',
    params: [
      len('W', '폭', 800), len('H', '높이', 1800), len('D', '깊이', 300), len('board', '판 두께', 18), len('backT', '뒤판 두께', 9), len('base', '걸레받이 높이', 60),
      count('cols', '가로 칸 수', 1), count('rows', '세로 칸 수', 5),
      len('pitch', '세로판 간격', 0, { formula: '(W - board) / cols' }), len('rise', '선반 간격', 0, { formula: '(H - base - board) / rows' }),
      mat('boardMat', '판 재료', '목재'), fin('boardFin', '판 마감색'),
    ],
    forms: [
      { name: '세로판', ...board(['-W/2', 0, '-W/2 + board', 'H'], '-D/2', 'D/2'), repeat: { count: 'cols + 1', step: ['pitch', 0, 0] } },
      { name: '선반', ...board([`${COL} + board`, SHELF, `${COL} + pitch`, `${SHELF} + board`], '-D/2', 'D/2 - backT'), repeat: { count: 'cols * (rows + 1)' } },
      { name: '뒤판', ...board(['-W/2 + board', 'base', '-W/2 + pitch', 'H'], 'D/2 - backT', 'D/2'), repeat: { count: 'cols', step: ['pitch', 0, 0] } },
      { name: '걸레받이', ...board(['-W/2 + board', 0, '-W/2 + pitch', 'base'], '-D/2 + 20', '-D/2 + 20 + board'), when: 'base > 0', repeat: { count: 'cols', step: ['pitch', 0, 0] } },
    ],
    types: [{ name: '800 × 1800', values: { W: 800, H: 1800 } }, { name: '1600 × 2100 두 줄', values: { W: 1600, H: 2100, cols: 2, rows: 6 } }],
  },
  {
    // 높이 1,200, 살의 안목 간격 100: 주택건설기준 등에 관한 규정 제18조제2항. 내부 계단 등은 900까지
    name: '난간', category: 'railing',
    params: [
      len('W', '길이', 2000, { scope: 'instance' }), len('H', '높이', 1200), len('up', '오르는 높이', 0, { scope: 'instance' }), len('ext', '손잡이 내밀기', 0, { scope: 'instance' }),
      len('post', '기둥 폭', 40), len('bar', '살 두께', 15), len('maxGap', '살 간격 한도 (안목)', 100),
      len('railW', '손잡이 폭', 50), len('railT', '손잡이 두께', 40), len('low', '아래 가로대까지 틈', 100), len('lowT', '아래 가로대 두께', 20),
      count('slope', '기울기', 0, { formula: 'up / W' }), count('bars', '살 개수', 0, { formula: 'max(0, ceil((W - 2*post - maxGap) / (bar + maxGap)))' }),
      len('gap', '살 간격 (안목)', 0, { formula: '(W - 2*post - bars*bar) / (bars + 1)' }),
      mat('frameMat', '기둥과 살 재료', '철재'), fin('frameFin', '기둥과 살 마감색'), mat('railMat', '손잡이 재료', '목재'), fin('railFin', '손잡이 마감색'),
    ],
    forms: [
      { name: '기둥', plane: 'front', outer: { rect: ['-W/2', 'slope*post/2 - abs(slope)*post/2', '-W/2 + post', `${UNDER_RAIL} + slope*post/2 + abs(slope)*post/2`] }, from: '-post/2', to: 'post/2', ...FRAME, repeat: { count: 2, step: ['W - post', 0, 'slope*(W - post)'] } },
      { name: '살', plane: 'front', outer: { rect: ['-W/2 + post + gap', `slope*(post + gap + bar/2) + ${OVER_LOW} - abs(slope)*bar/2`, '-W/2 + post + gap + bar', `slope*(post + gap + bar/2) + ${UNDER_RAIL} + abs(slope)*bar/2`] }, from: '-bar/2', to: 'bar/2', ...FRAME, repeat: { count: 'bars', step: ['gap + bar', 0, 'slope*(gap + bar)'] } },
      { name: '아래 가로대', plane: 'side', outer: { rect: ['-bar', '-lowT/2', 'bar', 'lowT/2'] }, from: 0, to: 0, ...FRAME, path: [['-W/2 + post', 0, 'low + lowT/2 + slope*post'], ['W/2 - post', 0, 'low + lowT/2 + slope*(W - post)']] },
      { name: '손잡이', plane: 'side', outer: { rect: ['-railW/2', '-railT/2', 'railW/2', 'railT/2'] }, from: 0, to: 0, material: 'railMat', finish: 'railFin', path: [['-W/2 - ext', 0, 'H - railT/2'], ['-W/2', 0, 'H - railT/2'], ['W/2', 0, 'H - railT/2 + up'], ['W/2 + ext', 0, 'H - railT/2 + up']] },
    ],
    types: [{ name: '기본 1200', values: { H: 1200 } }, { name: '내부 계단 900', values: { H: 900 } }],
  },
  STAIR_RAILING,
  ...STAIR_PRESETS,
  {
    name: '개구부', category: 'opening', params: [len('W', '폭', 900), len('H', '높이', 2100)], forms: [],
    types: [size(900, 2100), size(1200, 2100), size(1800, 2100)],
  },
];

/** 처음 들어 있는 패밀리와 그 유형들 */
export function presetFamilies(materialOf: (name: string) => GlobalId, newId: () => GlobalId, only?: readonly FamilyCategory[]): (Family | ElementType)[] {
  const made = new Map<string, Family>();
  const familyOf = (base: FamilyPreset): Family => {
    const p = base.category !== 'window' && base.category !== 'door' ? base : withVoids(base, (name) => name as GlobalId);
    const nested = p.nested?.map(({ preset, ...n }): FamilyNested => {
      const source = made.get(preset) ?? familyOf(FAMILY_PRESETS.find((x) => x.name === preset)!);
      return { ...n, id: newId(), family: nestCopy(source, {}), typeName: FAMILY_PRESETS.find((x) => x.name === preset)!.types[0]!.name };
    });
    const family: Family = {
      kind: 'family', id: newId(), name: p.name, category: p.category, ...(p.shared ? { shared: p.shared } : {}), ...(nested ? { nested } : {}),
      params: p.params.map((x) => (x.dataType === 'material' ? { ...x, value: materialOf(String(x.value)) } : x)),
      forms: p.forms.map((f): FamilyForm => ({ ...f, id: newId() })),
      ...(p.voids ? { voids: p.voids } : {}),
      ...(p.symbol ? { symbol: p.symbol } : {}),
    };
    made.set(p.name, family);
    return family;
  };
  return FAMILY_PRESETS.filter((p) => !only || only.includes(p.category)).flatMap((p) => {
    const family = familyOf(p);
    return [family, ...p.types.map((x): ElementType => ({ kind: 'type', ifcClass: `${CLASS_OF[p.category]}Type`, id: newId(), name: x.name, family: family.id, values: x.values, params: {} }))];
  });
}
