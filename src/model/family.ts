// 패밀리(문·창): 파라미터와 수식 → 값 → 형상. 형상은 저장하지 않는다 (결정사항 2026-12-26 (6)).
// 좌표계(types.ts FamilyForm): 원점 = 개구부 아래 가운데, x = 폭, y = 실외 쪽 +(0 = 벽 구조의 중심), z = 위.
import { regionOf, type Region } from '../geometry/clip';
import type { SolidForm } from '../geometry/kernel';
import { evaluate, ExprError, NAME, namesIn, RESERVED, type ExprValue } from './expr';
import type { GlobalId } from './globalId';
import type { ParameterRegistry } from './parameters';
import { arcInfo, bulgeThrough, checkProfile, loopArea, loopToProfile, reverseLoop, type LoopVertex } from './profile';
import type { ModelQuery } from './query';
import type { Element, ElementType, Expr, Family, FamilyCategory, FamilyForm, FamilyLine, FamilyParam, FamilyRecipe, FamilyRing, FamilyValues, ModelDoc, ParamValue, PartRole, Point2, Profile, WallLine } from './types';
import { coreSpan, isWall, lineDepth, wallPlan, wallWidth, type WallElement } from './wall';
import { WallJoins } from './wallJoin';

export type FamilyElement = Element & { readonly recipe: FamilyRecipe };
export const isFamily = (el: Element | undefined): el is FamilyElement => el?.recipe.kind === 'family';

/** 벽을 뚫는 크기: 모든 패밀리에 있어야 하는 파라미터 */
export const SIZE_KEYS = ['W', 'H'] as const;
/** 수식에서 쓸 수 있는 벽의 면 (y 좌표): 실외면·실내면, 구조의 실외 쪽·실내 쪽 */
export const HOST_KEYS = ['wallOut', 'wallIn', 'coreOut', 'coreIn'] as const;
export const CLASS_OF = { window: 'IfcWindow', door: 'IfcDoor' } as const satisfies Record<FamilyCategory, string>;
/** 놓을 때의 씰 높이 (mm) */
export const DEFAULT_SILL: Readonly<Record<FamilyCategory, number>> = { window: 900, door: 0 };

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
  /** 벽 선을 따라 잰 자리와 벽 선의 길이 */
  readonly s: number;
  readonly length: number;
  /** 곡면 벽의 반지름 (곧은 벽은 0) */
  readonly radius: number;
}

/** 벽이 없는 곳에서 미리 계산해 볼 때 (검사, IFC의 자기 좌표계) */
export const sampleFrame = (f: Partial<HostFrame> = {}): HostFrame => ({ origin: [0, 0], x: [1, 0], y: [0, 1], wallOut: 320, wallIn: -150, coreOut: 100, coreIn: -100, s: 0, length: 1e6, radius: 0, ...f });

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
  // 벽 선에서 왼쪽으로 잰 두 면 (익스플로드한 다른 조각까지)
  const faces = [ref, ref - wallWidth(plan.layers)].map((v) => side * v);
  for (const m of WallJoins.of(q, registry).mates(wall.id)) {
    const el = q.get(m.id, 'element');
    if (!isWall(el)) continue;
    const p = wallPlan(el, q, registry);
    const k = p.flipped ? -1 : 1;
    faces.push(k * lineDepth(p) + m.shift, k * (lineDepth(p) - wallWidth(p.layers)) + m.shift);
  }
  const face = faceFlipped ? -1 : 1;
  const out = faces.map((o) => side * face * (o - mid));
  const y: Point2 = [on.left[0] * side * face || 0, on.left[1] * side * face || 0];
  return {
    origin: [on.at[0] + on.left[0] * mid, on.at[1] + on.left[1] * mid],
    x: [y[1], -y[0] || 0], y,
    wallOut: Math.max(...out), wallIn: Math.min(...out), coreOut: (c1 - c0) / 2, coreIn: (c0 - c1) / 2,
    s: on.s, length: on.length, radius: on.radius,
  };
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
}
export interface FamilyShape {
  readonly width: number;
  readonly height: number;
  readonly get: Lookup;
  readonly solids: readonly FamilySolid[];
  /** 평면 기호 (레벨 평면) */
  readonly symbol: readonly WallLine[];
}

const within = <T>(label: string, f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof ExprError) throw new FamilyError(`${label}: ${e.message}`);
    throw e;
  }
};

/** 패밀리를 그 자리에 만든다. 만들 수 없으면 FamilyError (까닭은 화면에 그대로 보여 준다) */
export function buildFamily(family: Pick<Family, 'params' | 'forms' | 'symbol'>, type: FamilyValues, recipe: Pick<FamilyRecipe, 'values' | 'handFlipped'>, host: HostFrame): FamilyShape {
  const get = lookup(family, type, recipe.values ?? {}, host);
  for (const p of family.params) within(p.name, () => get(p.key));
  const num = (e: Expr): number => {
    const v = typeof e === 'number' ? e : evaluate(e, get);
    if (typeof v !== 'number') throw new ExprError(`숫자가 아님: ${String(e)}`);
    return v;
  };
  const shown = (when?: string): boolean => {
    if (!when) return true;
    const v = evaluate(when, get);
    if (typeof v !== 'boolean') throw new ExprError(`보이는 조건이 예/아니오가 아님: ${when}`);
    return v;
  };
  const [width, height] = SIZE_KEYS.map((k) => Number(get(k))) as [number, number];
  if (!(width >= 1) || !(height >= 1)) throw new FamilyError('폭과 높이는 1 mm 이상이어야 함');
  const hand = recipe.handFlipped ? -1 : 1;
  /** 자기 좌표 (x, y) → 레벨 평면 */
  const plan = (x: number, y: number): Point2 => [host.origin[0] + host.x[0] * x * hand + host.y[0] * y, host.origin[1] + host.x[1] * x * hand + host.y[1] * y];
  const ring = (r: FamilyRing): Point2[] => {
    if ('points' in r) return r.points.map((p): Point2 => [num(p[0]), num(p[1])]);
    const [x0, y0, x1, y1] = r.rect.map(num) as [number, number, number, number];
    if (!(x1 - x0 >= 0.01) || !(y1 - y0 >= 0.01)) throw new ExprError('사각형의 크기가 0 이하');
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  };
  const solids = family.forms.flatMap((f): FamilySolid[] =>
    within(f.name, () => {
      if (!shown(f.when)) return [];
      const ends = [num(f.from), num(f.to)];
      const [lo, hi] = [Math.min(...ends), Math.max(...ends)];
      if (hi - lo < 0.01) throw new ExprError('밀어낸 길이가 0');
      const outer = ring(f.outer);
      const holes = (f.holes ?? []).map(ring);
      const material = f.material ? (get(f.material) as GlobalId | null) : null;
      const finish = f.finish ? (get(f.finish) as GlobalId | null) : null;
      const base = { id: f.id, part: f.part ?? ('none' as const), material, ...(finish ? { finish } : {}) };
      const make = (map: (p: Point2) => Point2): Profile => {
        const turn = (pts: readonly Point2[]) => {
          const l = pts.map(map) as LoopVertex[];
          return loopToProfile(loopArea(l) < 0 ? reverseLoop(l) : l);
        };
        const p: Profile = { ...turn(outer), ...(holes.length ? { holes: holes.map(turn) } : {}) };
        const bad = checkProfile(p)[0];
        if (bad) throw new ExprError(bad[1]);
        return p;
      };
      if (f.plane === 'plan') return [{ ...base, solid: { void: false, profile: make((p) => plan(p[0], p[1])), z0: lo, z1: hi } }];
      // 구멍 없는 사각형은 바닥에서 올린 상자와 같다 (형상 커널 없이 바로)
      if ('rect' in f.outer && !holes.length) {
        make((p) => p);
        const [[a0, z0], , [a1, z1]] = outer as [Point2, Point2, Point2];
        const box: Point2[] = f.plane === 'front' ? [[a0, lo], [a1, lo], [a1, hi], [a0, hi]] : [[lo, a0], [hi, a0], [hi, a1], [lo, a1]];
        const l = box.map(([x, y]) => plan(x, y)) as LoopVertex[];
        return [{ ...base, solid: { void: false, profile: loopToProfile(loopArea(l) < 0 ? reverseLoop(l) : l), z0, z1 } }];
      }
      const o = host.origin;
      if (f.plane === 'front') return [{ ...base, solid: { void: false, kind: 'extrude', profile: make((p) => [p[0] * hand, p[1]]), plane: { line: [o, [o[0] + host.x[0] * 1000, o[1] + host.x[1] * 1000]] }, z0: -hi, z1: -lo } }]; // 면의 법선이 실내 쪽
      return [{ ...base, solid: { void: false, kind: 'extrude', profile: make((p) => p), plane: { line: [o, [o[0] + host.y[0] * 1000, o[1] + host.y[1] * 1000]] }, ...(hand > 0 ? { z0: lo, z1: hi } : { z0: -hi, z1: -lo }) } }];
    }),
  );
  const symbol = (family.symbol ?? []).flatMap((l, i) =>
    within(`평면 기호 ${i + 1}`, () => {
      if (!shown(l.when)) return [];
      const at = (p: readonly [Expr, Expr]) => plan(num(p[0]), num(p[1]));
      return [{ a: at(l.a), b: at(l.b), ...(l.mid ? { mid: at(l.mid) } : {}) }];
    }),
  );
  return { width, height, get, solids, symbol };
}

// ───────── 문서의 문·창 ─────────
export interface WallOpening {
  readonly id: GlobalId;
  readonly region: Region;
  /** 절대 높이 */
  readonly z0: number;
  readonly z1: number;
  readonly width: number;
  readonly height: number;
}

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
      this.frames.set(el.id, (f = wall ? hostFrame(this.q, this.registry, wall, el.recipe.at, !!el.recipe.faceFlipped) : null));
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
    return buildFamily(family, type.values ?? {}, el.recipe, local ? { ...frame, origin: [0, 0], x: [1, 0], y: [0, 1] } : frame);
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
      if (!s || !isFamily(el) || !this.q.levelOf(id)) return [];
      const f = this.frame(el)!;
      const pad = 10 + (f.radius ? s.width ** 2 / (4 * f.radius) : 0); // 휜 벽은 폭만큼 더 두껍다
      const at = (x: number, y: number): Point2 => [f.origin[0] + f.x[0] * x + f.y[0] * y, f.origin[1] + f.x[1] * x + f.y[1] * y];
      const w = s.width / 2;
      const z0 = this.q.baseZ(el, this.registry);
      return [{ id, region: regionOf({ outer: [at(-w, f.wallIn - pad), at(w, f.wallIn - pad), at(w, f.wallOut + pad), at(-w, f.wallOut + pad)] }), z0, z1: z0 + s.height, width: s.width, height: s.height }];
    });
  }
}

// ───────── 검사 ─────────
/** 패밀리 정의의 문제. 없으면 null */
export function familyProblem(f: Pick<Family, 'params' | 'forms' | 'symbol'>): string | null {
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
  // 꺼져 있는 형상의 수식도 읽을 수 있어야 한다
  const known = (e: Expr | undefined, label: string): string | null => {
    if (typeof e !== 'string') return null;
    try {
      const bad = namesIn(e).find((n) => !keys.has(n) && !(HOST_KEYS as readonly string[]).includes(n));
      return bad ? `${label}: 없는 파라미터: ${bad}` : null;
    } catch (x) {
      return `${label}: ${(x as Error).message}`;
    }
  };
  const ringExprs = (r: FamilyRing): Expr[] => ('rect' in r ? [...r.rect] : r.points.flat());
  for (const p of f.params) if (p.formula) { const m = known(p.formula, p.name); if (m) return m; }
  for (const x of f.forms) for (const e of [x.from, x.to, x.when, ...ringExprs(x.outer), ...(x.holes ?? []).flatMap(ringExprs)]) { const m = known(e, x.name); if (m) return m; }
  for (const [i, l] of (f.symbol ?? []).entries()) for (const e of [...l.a, ...l.b, ...(l.mid ?? []), l.when]) { const m = known(e, `평면 기호 ${i + 1}`); if (m) return m; }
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
export const familyMaterials = (f: Pick<Family, 'params'>, values: FamilyValues = {}): GlobalId[] => refs(f, values, 'material');
export const familyFinishes = (f: Pick<Family, 'params'>, values: FamilyValues = {}): GlobalId[] => refs(f, values, 'finish');
const refs = (f: Pick<Family, 'params'>, values: FamilyValues, dataType: 'material' | 'finish'): GlobalId[] =>
  f.params.filter((p) => p.dataType === dataType).flatMap((p) => [p.value, values[p.key]]).filter((v): v is GlobalId => typeof v === 'string');

// ───────── 처음 들어 있는 패밀리 (치수는 루시가 정한 기본값) ─────────
type PresetMaterial = 'PVC 창틀' | '유리' | '목재' | '철재';
interface FamilyPreset {
  readonly name: string;
  readonly category: FamilyCategory;
  /** 재료 파라미터의 값은 재료 이름 */
  readonly params: readonly FamilyParam[];
  readonly forms: readonly Omit<FamilyForm, 'id'>[];
  readonly symbol?: readonly FamilyLine[];
  readonly types: readonly { readonly name: string; readonly values: FamilyValues }[];
}
const len = (key: string, name: string, value: number, more: Partial<FamilyParam> = {}): FamilyParam => ({ key, name, dataType: 'length', scope: 'type', value, ...more });
const mat = (key: string, name: string, value: PresetMaterial): FamilyParam => ({ key, name, dataType: 'material', scope: 'type', value });
const fin = (key: string, name: string): FamilyParam => ({ key, name, dataType: 'finish', scope: 'type', value: null });
const WINDOW_PARAMS = (w: number, h: number): FamilyParam[] => [
  len('W', '폭', w), len('H', '높이', h),
  len('frame', '틀 폭', 60), len('depth', '틀 깊이', 100), len('pos', '틀 위치', 0), len('glassT', '유리 두께', 24),
  { key: 'sill', name: '외부 창대', dataType: 'boolean', scope: 'type', value: true }, len('sillOut', '창대 내밀기', 30),
  mat('frameMat', '창틀 재료', 'PVC 창틀'), fin('frameFin', '창틀 마감색'), mat('glassMat', '유리 재료', '유리'), mat('sillMat', '창대 재료', '철재'),
];
const SILL: Omit<FamilyForm, 'id'> = { name: '외부 창대', plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 20] }, from: 'pos + depth/2', to: 'wallOut + sillOut', material: 'sillMat', when: 'sill and wallOut + sillOut > pos + depth/2' };
const glass = (name: string, rect: readonly [Expr, Expr, Expr, Expr]): Omit<FamilyForm, 'id'> => ({ name, plane: 'front', outer: { rect }, from: 'pos - glassT/2', to: 'pos + glassT/2', material: 'glassMat' });
const size = (w: number, h: number) => ({ name: `${w} × ${h}`, values: { W: w, H: h } });

export const FAMILY_PRESETS: readonly FamilyPreset[] = [
  {
    name: '고정창', category: 'window', params: WINDOW_PARAMS(1200, 1500),
    forms: [
      { name: '창틀', plane: 'front', outer: { rect: ['-W/2', 0, 'W/2', 'H'] }, holes: [{ rect: ['-W/2 + frame', 'frame', 'W/2 - frame', 'H - frame'] }], from: 'pos - depth/2', to: 'pos + depth/2', material: 'frameMat', finish: 'frameFin' },
      glass('유리', ['-W/2 + frame', 'frame', 'W/2 - frame', 'H - frame']), SILL,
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
      glass('오른쪽 유리', ['-W/2 + split + frame/2', 'frame', 'W/2 - frame', 'H - frame']), SILL,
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
];

/** 처음 들어 있는 패밀리와 그 유형들 */
export function presetFamilies(materialOf: (name: string) => GlobalId, newId: () => GlobalId): (Family | ElementType)[] {
  return FAMILY_PRESETS.flatMap((p) => {
    const family: Family = {
      kind: 'family', id: newId(), name: p.name, category: p.category,
      params: p.params.map((x) => (x.dataType === 'material' ? { ...x, value: materialOf(String(x.value)) } : x)),
      forms: p.forms.map((f) => ({ id: newId(), ...f })),
      ...(p.symbol ? { symbol: p.symbol } : {}),
    };
    return [family, ...p.types.map((x): ElementType => ({ kind: 'type', ifcClass: `${CLASS_OF[p.category]}Type`, id: newId(), name: x.name, family: family.id, values: x.values, params: {} }))];
  });
}
