// 계단 난간: 곧은 구간 하나를 만드는 패밀리와, 그것을 계단의 구간마다 끼우는 자리 (결정사항 2026-12-28 (8)).
// 구간의 원점 = 길이의 가운데, 시작하는 면의 높이. 디딤판 k(1부터)의 윗면 = k × 단높이. 단높이가 0이면 평평한 참의 난간이다.
// 난간의 높이는 단코를 이은 선에서 잰다. 꺾이는 곳은 엄지기둥이 높이의 차이를 받는다.
import type { Expr, FamilyForm, FamilyParam } from './types';

type Form = Omit<FamilyForm, 'id'>;
type P = readonly [string, string];
const len = (key: string, name: string, value: number, more: Partial<FamilyParam> = {}): FamilyParam => ({ key, name, dataType: 'length', scope: 'type', value, ...more });
const count = (key: string, name: string, formula: string): FamilyParam => ({ key, name, dataType: 'number', scope: 'type', value: 1, formula });
const yes = (key: string, name: string, value: boolean, scope: 'type' | 'instance' = 'type'): FamilyParam => ({ key, name, dataType: 'boolean', scope, value });
const HERE = { scope: 'instance' } as const;

const FRAME = { material: 'frameMat', finish: 'frameFin' } as const;
const LOOK: readonly FamilyParam[] = [
  { key: 'frameMat', name: '기둥과 살 재료', dataType: 'material', scope: 'type', value: '철재' }, { key: 'frameFin', name: '기둥과 살 마감색', dataType: 'finish', scope: 'type', value: null },
  { key: 'railMat', name: '손잡이 재료', dataType: 'material', scope: 'type', value: '목재' }, { key: 'railFin', name: '손잡이 마감색', dataType: 'finish', scope: 'type', value: null },
];

/** 단코 선에 맞춘 손잡이 가운데의 높이와 밑면 */
const NOSE = (x: string) => `R*(1 + (${x} + W/2)/D)`;
const AXIS = 'H - railT/2';
const UNDER = (x: string) => `${NOSE(x)} + ${AXIS} - railT/2*sqrt(1 + R*R/(D*D))`;
/** 몇째 살(k)의 가운데, 선 자리의 높이 */
const AT = (k: string) => `(-W/2 + (${k} + 0.5)*D/per)`;
const FOOT = (k: string) => `R*(floor((${k})/per + 0.0001) + 1) - if(hang, drop, 0)`;
const bar = (name: string, k: string, w: string, more: Partial<Form>): Form => ({
  name, plane: 'front', ...FRAME, from: '-bar/2', to: 'bar/2', ...more,
  outer: { points: [[`${AT(k)} - ${w}/2`, FOOT(k)], [`${AT(k)} + ${w}/2`, FOOT(k)], [`${AT(k)} + ${w}/2`, UNDER(`${AT(k)} + ${w}/2`)], [`${AT(k)} - ${w}/2`, UNDER(`${AT(k)} - ${w}/2`)]] },
});

export const STAIR_RAILING = {
  name: '계단 난간', category: 'railing' as const, shared: true as const,
  params: [
    len('W', '길이', 2160, HERE), len('H', '높이', 900), len('R', '단높이', 170, HERE), len('T', '디딤판 너비', 270, HERE),
    yes('hang', '계단 옆면에 붙이기', false), len('drop', '옆면에 붙는 길이', 120),
    len('post', '기둥 폭', 40), len('bar', '살 두께', 15), len('maxGap', '살 간격 한도 (안목)', 100), len('railW', '손잡이 폭', 50), len('railT', '손잡이 두께', 40),
    yes('p0', '첫 기둥', true, 'instance'), yes('p1', '끝 기둥', true, 'instance'),
    yes('newel', '엄지기둥', false, 'instance'), len('rise', '엄지기둥 더 올리기', 0, HERE), len('ext0', '손잡이 앞으로 늘이기', 0, HERE), len('ext1', '손잡이 뒤로 늘이기', 0, HERE),
    count('m', '디딤판 수', 'if(R > 0, max(1, round(W/T)), 1)'), len('D', '정해진 디딤판 너비', 270, { formula: 'W/m' }),
    count('per', '디딤판마다 살', 'max(1, ceil(D/(bar + maxGap) - 0.001))'), count('all', '살 개수', 'm*per'),
    len('nw', '엄지기둥 폭', 40, { formula: 'if(hang, bar, post)' }),
    ...LOOK,
  ] as FamilyParam[],
  forms: [
    bar('첫 기둥', '0', 'post', { when: 'p0' }),
    bar('끝 기둥', '(all - 1)', 'post', { when: 'p1 and (all > 1 or not p0)' }),
    bar('살', 'i', 'bar', { when: '(i > 0 or not p0) and (i < all - 1 or not p1)', repeat: { count: 'all' } }),
    { name: '엄지기둥', plane: 'front', outer: { rect: ['W/2 + ext1 - nw/2', 'R*(m + 1) - if(hang, drop, 0)', 'W/2 + ext1 + nw/2', 'R*(m + 1) + H + rise'] }, from: '-nw/2', to: 'nw/2', ...FRAME, when: 'newel' },
    {
      name: '손잡이', plane: 'side', outer: { rect: ['-railW/2', '-railT/2', 'railW/2', 'railT/2'] }, from: 0, to: 0, material: 'railMat', finish: 'railFin',
      path: [
        ['-W/2 - max(0, ext0)', 0, `R + ${AXIS}`],
        ['-W/2 - min(0, ext0)', 0, `${NOSE('(-W/2 - min(0, ext0))')} + ${AXIS}`],
        ['W/2 + min(0, ext1 - if(newel, nw/2, 0))', 0, `${NOSE('(W/2 + min(0, ext1 - if(newel, nw/2, 0)))')} + ${AXIS}`],
        ['W/2 + max(0, ext1 - if(newel, nw/2, 0))', 0, `R*(m + 1) + ${AXIS}`],
      ],
    },
  ] as Form[],
  types: [{ name: '디딤판 위', values: { hang: false } }, { name: '계단 옆면', values: { hang: true } }],
};

/** 계단 패밀리에 더하는 파라미터 */
export const RAIL_PARAMS: readonly FamilyParam[] = [
  yes('railL', '왼쪽 난간 (꺾이는 안쪽)', true, 'instance'), yes('railR', '오른쪽 난간 (바깥쪽)', false, 'instance'),
  yes('hang', '난간을 옆면에 붙이기', false), len('railH', '난간 높이', 900),
  // 계단 끝에서 난간의 가운데까지. 옆면에 붙이면 밖으로 살 두께의 절반
  len('edge', '난간 자리', 40, { formula: 'if(hang, -7.5, 40)' }), len('nw', '난간 엄지기둥 폭', 40, { formula: 'if(hang, 15, 40)' }),
  ...LOOK.map((p) => ({ ...p, name: `난간 ${p.name}` })),
];

/** 끼운 난간 한 구간 (패밀리는 presetFamilies가 넣는다) */
export interface PresetNested {
  readonly name: string;
  readonly preset: string;
  readonly at: readonly [Expr, Expr, Expr];
  readonly angle: Expr;
  readonly when: string;
  readonly values: Readonly<Record<string, Expr | boolean>>;
}
/** 나아가는 쪽의 각도 → [가로, 앞뒤] */
const DIR: Readonly<Record<number, readonly [number, number]>> = { 90: [0, 1], 180: [-1, 0], 270: [0, -1] };

interface Run {
  readonly name: string;
  readonly start: P;
  readonly to: 90 | 180 | 270;
  readonly length: string;
  /** 시작하는 면까지 오른 단수. 평평한 구간이면 그 면 */
  readonly base: string;
  readonly side: 'railL' | 'railR';
  readonly when?: string;
  /** 구간의 디딤판 너비. 없으면 평평하다. 조건부면 수식 */
  readonly tread?: string;
  readonly climb?: string;
  readonly p0?: string | boolean;
  readonly p1?: string | boolean;
  /** 끝의 엄지기둥이 더 오르는 단수 */
  readonly newel?: string;
  readonly ext0?: string;
  readonly ext1?: string;
}
const run = (r: Run): PresetNested => {
  const [dx, dy] = DIR[r.to]!;
  const mid = (a: string, d: number) => (d ? `(${a}) ${d > 0 ? '+' : '-'} (${r.length})/2` : a);
  return {
    name: r.name, preset: STAIR_RAILING.name, angle: r.to, at: [mid(r.start[0], dx), mid(r.start[1], dy), `(${r.base})*R`],
    when: [r.side, `${r.length} > nw`, ...(r.when ? [r.when] : [])].map((x) => `(${x})`).join(' and '),
    values: {
      W: r.length, H: 'railH', R: r.climb ?? (r.tread ? 'R' : 0), T: r.tread ?? 270, hang: 'hang', p0: r.p0 ?? false, p1: r.p1 ?? false, newel: r.newel !== undefined, rise: r.newel ? `(${r.newel})*R` : 0,
      ext0: r.ext0 ?? 0, ext1: r.ext1 ?? 0, frameMat: 'frameMat', frameFin: 'frameFin', railMat: 'railMat', railFin: 'railFin',
    },
  };
};

const AFTER = 'edge - nw/2';
const L = 'railL' as const;
const Rt = 'railR' as const;

export const straightRails: readonly PresetNested[] = [
  run({ name: '왼쪽', start: ['-W/2 + edge', '0'], to: 90, length: '(n - 1)*T', base: '0', side: L, tread: 'T', p0: true, p1: true }),
  run({ name: '오른쪽', start: ['W/2 - edge', '0'], to: 90, length: '(n - 1)*T', base: '0', side: Rt, tread: 'T', p0: true, p1: true }),
];

/** 꺾이는 정사각형 자리의 바깥쪽: 돌음단은 디딤판마다 평평한 구간. in = 들어오는 변의 바깥 끝, 나아가는 쪽은 to → to + 90 */
function outside(name: string, inAt: P, to: 90 | 180, base: string, when: string | undefined, last: string): PresetNested[] {
  const next = (to + 90) as 180 | 270;
  const [d, e] = [DIR[to]!, DIR[next]!];
  const go = (p: P, v: readonly [number, number], s: string): P => [v[0] ? `${p[0]} ${v[0] > 0 ? '+' : '-'} ${s}` : p[0], v[1] ? `${p[1]} ${v[1] > 0 ? '+' : '-'} ${s}` : p[1]];
  const corner = go(inAt, d, '(W - edge)');
  const three = [when, 'turn == 3'].filter(Boolean).join(' and ');
  const [near, far] = ['W*tan(30)', '(W - edge - W*tan(30))'];
  return [
    run({ name: `${name} 바깥 1`, start: inAt, to, length: `if(turn == 3, ${near}, W - edge)`, base: `${base} + 1`, side: Rt, when, newel: 'if(turn == 1, 0, 1)' }),
    run({ name: `${name} 바깥 2`, start: go(inAt, d, near), to, length: far, base: `${base} + 2`, side: Rt, when: three, newel: '0', ext0: '-nw/2' }),
    run({ name: `${name} 바깥 3`, start: corner, to: next, length: far, base: `${base} + 2`, side: Rt, when: three, newel: '1', ext0: '-nw/2' }),
    run({ name: `${name} 바깥 4`, start: go(corner, e, `if(turn == 3, ${far}, 0)`), to: next, length: `if(turn == 3, ${near}, W - edge)`, base: `${base} + turn`, side: Rt, when, newel: last, ext0: '-nw/2' }),
  ];
}

export const cornerRails: readonly PresetNested[] = [
  run({ name: '아래 안쪽', start: ['-W/2 + edge', '0'], to: 90, length: 'a*T', base: '0', side: L, tread: 'T', p0: true, newel: 'turn', ext1: 'edge' }),
  run({ name: '위 안쪽', start: ['-W/2', 'a*T + edge'], to: 180, length: 'b*T', base: 'a + turn', side: L, tread: 'T', p1: true, ext0: AFTER }),
  run({ name: '아래 바깥쪽', start: ['W/2 - edge', '0'], to: 90, length: 'a*T', base: '0', side: Rt, tread: 'T', p0: true }),
  ...outside('꺾임', ['W/2 - edge', 'a*T'], 90, 'a', undefined, '1'),
  run({ name: '위 바깥쪽', start: ['-W/2', 'a*T + W - edge'], to: 180, length: 'b*T', base: 'a + turn', side: Rt, tread: 'T', p1: true, ext0: '-nw/2' }),
];

const HALF = '(turn == 1 and mids == 0)';
const DEEP = '(if(landing > 0, landing, W) - edge)';
const FAR = '-W/2 - gap - W + edge';
export const halfRails: readonly PresetNested[] = [
  run({ name: '아래 안쪽', start: ['-W/2 + edge', '0'], to: 90, length: 'a*T', base: '0', side: L, tread: 'T', p0: true, newel: 'if(mids > 0, turn, turn - 1)', ext1: 'edge' }),
  run({ name: '사이 안쪽', start: ['-W/2', 'a*T + edge'], to: 180, length: 'gap', base: 'a + turn', side: L, tread: 'gap/max(1, mids)', climb: 'if(mids > 0, R, 0)', newel: 'if(mids > 0, turn, turn + 1)', ext0: AFTER, ext1: 'edge' }),
  run({ name: '위 안쪽', start: ['-W/2 - gap - edge', 'a*T'], to: 270, length: 'b*T', base: 'a + turns', side: L, tread: 'T', p1: true, ext0: AFTER }),
  run({ name: '아래 바깥쪽', start: ['W/2 - edge', '0'], to: 90, length: 'a*T', base: '0', side: Rt, tread: 'T', p0: true }),
  run({ name: '참 바깥 1', start: ['W/2 - edge', 'a*T'], to: 90, length: DEEP, base: 'a + 1', side: Rt, when: HALF, newel: '0' }),
  run({ name: '참 바깥 2', start: ['W/2 - edge', `a*T + ${DEEP}`], to: 180, length: '(2*W + gap - 2*edge)', base: 'a + 1', side: Rt, when: HALF, newel: '0', ext0: '-nw/2' }),
  run({ name: '참 바깥 3', start: [FAR, `a*T + ${DEEP}`], to: 270, length: DEEP, base: 'a + 1', side: Rt, when: HALF, newel: '1', ext0: '-nw/2' }),
  ...outside('첫 꺾임', ['W/2 - edge', 'a*T'], 90, 'a', `not ${HALF}`, 'if(mids > 0, 1, 0)'),
  run({ name: '사이 바깥쪽', start: ['-W/2', 'a*T + W - edge'], to: 180, length: 'gap', base: 'a + turn', side: Rt, when: `not ${HALF}`, tread: 'gap/max(1, mids)', climb: 'if(mids > 0, R, 0)', newel: 'if(mids > 0, 0, 1)', ext0: '-nw/2' }),
  ...outside('둘째 꺾임', ['-W/2 - gap', 'a*T + W - edge'], 180, 'a + turn + mids', `not ${HALF}`, '1'),
  run({ name: '위 바깥쪽', start: [FAR, 'a*T'], to: 270, length: 'b*T', base: 'a + turns', side: Rt, tread: 'T', p1: true, ext0: '-nw/2' }),
];
