// 일조시간: 하루 동안 한 점에 해가 드는 시간을 1분 단위로 센다 (결정사항 2026-12-31 (4)).
// 기준(몇 시부터 몇 시까지, 몇 분)은 코드가 아니라 src/knowledge/sunRules.json에 있다.
import rules from '../knowledge/sunRules.json';
import { sunPosition, sunVector, type SolarSite } from './sun';
import type { TriTree } from './triTree';
import type { Vec3 } from './workPlane';

export interface SunRule {
  readonly id: 'run' | 'sum';
  /** run = 이어서, sum = 모두 더해 */
  readonly kind: 'run' | 'sum';
  /** 재는 시간 (0시부터 분) */
  readonly from: number;
  readonly to: number;
  /** 있어야 하는 시간 (분) */
  readonly need: number;
  readonly basis: string;
  readonly url: string;
  readonly checked: string;
}
export const SUN_RULES = rules as readonly SunRule[];
export const ruleOf = (id: SunRule['id']): SunRule => SUN_RULES.find((r) => r.id === id)!;
export const DAY_FROM = Math.min(...SUN_RULES.map((r) => r.from));
export const DAY_TO = Math.max(...SUN_RULES.map((r) => r.to));

export interface SunDay {
  readonly month: number;
  readonly day: number;
  /** true = 진태양시(해가 정남에 오는 때가 12시), false = 표준시 */
  readonly solar: boolean;
}
/** 1분마다 (그 분의 가운데) 해가 있는 쪽. 해가 진 때는 null */
export function sunMinutes(site: SolarSite, d: SunDay): (Vec3 | null)[] {
  return Array.from({ length: DAY_TO - DAY_FROM }, (_, i) => {
    const p = sunPosition(site, { month: d.month, day: d.day, minute: DAY_FROM + i + 0.5 }, d.solar);
    return p.altitude > 0 ? sunVector(p, site.trueNorth) : null;
  });
}

/**
 * 1분마다 해가 드는가. n은 면이 바라보는 쪽(등진 해는 들지 않는다).
 * step을 주면 그 간격으로만 보고, 바뀌는 자리만 1분까지 좁힌다 (면의 일조 지도용. 간격보다 짧게 스치는 해는 놓칠 수 있다)
 */
export function litMinutes(tree: TriTree, p: Vec3, n: Vec3 | null, suns: readonly (Vec3 | null)[], step = 1): Uint8Array {
  const out = new Uint8Array(suns.length);
  const lit = (i: number): number => {
    const s = suns[i];
    if (!s || (n && n[0] * s[0] + n[1] * s[1] + n[2] * s[2] <= 1e-6)) return 0;
    return tree.hit(p, s) ? 0 : 1;
  };
  if (step <= 1) return out.map((_, i) => lit(i));
  const between = (a: number, va: number, b: number, vb: number): void => {
    if (va === vb || b - a < 2) {
      if (va === vb) out.fill(va, a + 1, b);
      return;
    }
    const m = (a + b) >> 1;
    const vm = (out[m] = lit(m));
    between(a, va, m, vm);
    between(m, vm, b, vb);
  };
  let last = 0;
  out[0] = lit(0);
  while (last < suns.length - 1) {
    const next = Math.min(suns.length - 1, last + step);
    out[next] = lit(next);
    between(last, out[last]!, next, out[next]!);
    last = next;
  }
  return out;
}

/** 기준대로 센 시간 (분) */
export function measured(lit: Uint8Array, r: SunRule): number {
  let [sum, run, best] = [0, 0, 0];
  for (let i = r.from - DAY_FROM; i < r.to - DAY_FROM; i++) {
    if (lit[i]) best = Math.max(best, ++run), sum++;
    else run = 0;
  }
  return r.kind === 'run' ? best : sum;
}

/** 해가 드는 때들 [시작, 끝) (0시부터 분) */
export function spans(lit: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  lit.forEach((v, i) => {
    if (!v) return;
    const last = out.at(-1);
    if (last && last[1] === DAY_FROM + i) last[1]++;
    else out.push([DAY_FROM + i, DAY_FROM + i + 1]);
  });
  return out;
}
