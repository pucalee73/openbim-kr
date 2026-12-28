// 기본 계단 셋: 곧은 계단, ㄱ자, ㄷ자 (결정사항 2026-12-28 (7)).
// 원점 = 첫 챌판 아래의 가운데, 앞(-y)에서 뒤(+y)로 오르기 시작하고 왼쪽으로 꺾인다(뒤집으면 오른쪽).
// 치수는 마감면 기준이다: 디딤판 k(1부터)의 윗면 = k × 단높이. 콘크리트는 마감 두께(ft, fr)만큼 안에 있다.
// 단수 n은 챌판의 수다. 디딤판은 n − 1개이고, 마지막 챌판은 위 바닥의 옆면이다.
import { cornerRails, halfRails, RAIL_PARAMS, straightRails, type PresetNested } from './stairRailing';
import type { Expr, FamilyForm, FamilyLine, FamilyParam } from './types';

type Form = Omit<FamilyForm, 'id'>;
type P = readonly [Expr, Expr];
const len = (key: string, name: string, value: number, more: Partial<FamilyParam> = {}): FamilyParam => ({ key, name, dataType: 'length', scope: 'type', value, ...more });
const count = (key: string, name: string, value: number, more: Partial<FamilyParam> = {}): FamilyParam => ({ key, name, dataType: 'number', scope: 'instance', value, ...more });
const HERE = { scope: 'instance' } as const;

const CORE = { material: 'coreMat' } as const;
const TREAD = { material: 'stepMat', finish: 'stepFin', part: 'interior' } as const;
/** 계단판의 수직 두께 (경사에 직각인 두께가 slabT) */
const V = 'slabT*sqrt(1 + R*R/(T*T))';

/** 나아가는 거리 s와 높이 z로 쓴 단면을 놓는 법. line(s) = 그 방향의 좌표 */
interface Way {
  readonly plane: 'side' | 'front';
  readonly line: (s: string) => string;
  /** 좌표가 줄어드는 쪽으로 나아가는가 */
  readonly back: boolean;
  readonly from: string;
  readonly to: string;
}
const strip = (w: Way, s0: string, s1: string, z0: string, z1: string): Pick<Form, 'plane' | 'outer' | 'from' | 'to'> => ({
  plane: w.plane, from: w.from, to: w.to, outer: { rect: w.back ? [w.line(s1), z0, w.line(s0), z1] : [w.line(s0), z0, w.line(s1), z1] },
});

interface Flight {
  readonly name: string;
  readonly way: Way;
  /** 시작하는 면까지 오른 단수 */
  readonly base: string;
  /** 디딤판의 수 */
  readonly n: string;
  readonly depth?: string;
  readonly when?: string;
  /** 이 조건이면 끝에 평평한 참이 온다: 계단판의 밑면이 참의 밑면까지 이어진다 (단높이가 참 두께보다 크면 둘이 떨어지므로) */
  readonly landing?: string;
  /** 끝이 위 바닥인가: 계단판의 밑면이 위 슬라브의 밑면까지 이어진다 */
  readonly last?: boolean;
}

/** 곧게 오르는 부분: 계단판 하나, 디딤판 마감, 챌판 마감(끝에서 만나는 면의 것까지 n + 1개) */
function flight({ name, way, base, n, depth: T = 'T', when, landing, last }: Flight): Form[] {
  const first = base === '0';
  const top = `(${base} + i + 1)*R`;
  const v = V.replaceAll('T*T', `${T}*${T}`);
  const on = (...x: (string | undefined)[]) => x.filter(Boolean).map((e) => `(${e})`).join(' and ');
  const end = `(${n})*${T} + fr`;
  /** 계단판 밑면이 끝나는 높이 (바닥에서 잘리기 전) */
  const soffit = `(${base} + ${n})*R - ft - ${v}`;
  /** 끝난 면에서 높이 under의 밑면을 만날 때까지 같은 기울기로 이어 가는 쐐기 */
  const wedge = (label: string, under: string, cond: string): Form => ({
    name: `${name} ${label}`.trim(), plane: way.plane, from: way.from, to: way.to, ...CORE, when: on(when, cond, `${n} > 0`, `${under} > max(0, ${soffit})`),
    outer: { points: [[way.line(end), under], [way.line(end), `max(0, ${soffit})`], [way.line(`${end} + ${T}*(${under} - (${soffit}))/R`), under]] },
  });
  return [
    ...(landing ? [wedge('참 밑 이음', `(${base} + ${n} + 1)*R - ft - slabT`, landing)] : []),
    {
      name: `${name} 계단판`.trim(), plane: way.plane, from: way.from, to: way.to, ...CORE, when: on(when, `${n} > 0`),
      outer: {
        points: [
          [way.line('fr'), first ? 0 : `(${base})*R - ft`],
          { repeat: n, points: [[way.line(`i*${T} + fr`), `${top} - ft`], [way.line(`(i + 1)*${T} + fr`), `${top} - ft`]] },
          [way.line(end), `max(0, (${base} + ${n})*R - ft - ${v})`],
          // 첫 계단판의 밑면은 바닥에서 잘린다
          first ? [way.line(`min(${end}, fr + (ft + ${v})*${T}/R)`), 0] : [way.line('fr'), `max(0, (${base})*R - ft - ${v})`],
        ],
      },
    },
    { name: `${name} 디딤판`.trim(), ...strip(way, `i*${T}`, `(i + 1)*${T} + fr`, `${top} - ft`, top), ...TREAD, when: on(when, 'ft > 0'), repeat: { count: n } },
    { name: `${name} 챌판`.trim(), ...strip(way, `i*${T}`, `i*${T} + fr`, `(${base} + i)*R`, `${top} - ft`), ...TREAD, when: on(when, 'fr > 0'), repeat: { count: `${n} + 1` } },
    // 바닥 끝에서 시작하는 계단: 계단판의 밑면이 바닥 윗면에서 잘리지 않고 아래 슬라브의 밑면까지 내려간다
    ...(first ? [((deep): Form => ({
      name: `${name} 아래 바닥 이음`.trim(), plane: way.plane, from: way.from, to: way.to, ...CORE, when: on(when, 'botS > 0', `${n} > 0`),
      outer: { points: [[way.line('0'), 0], [way.line('0'), `-${deep}`], [way.line(`fr + ${T}*(ft + ${v} - ${deep})/R`), `-${deep}`], [way.line(`min(${end}, fr + (ft + ${v})*${T}/R)`), 0]] },
    }))(`min(botF + botS, ft + ${v} + fr*R/${T})`)] : []),
    ...(last ? [wedge('위 바닥 밑 이음', 'H - topF - topS', 'topS > 0')] : []),
  ];
}

interface Corner {
  readonly name: string;
  /** 안쪽 모서리에서 (들어오는 변을 따라 바깥으로 u, 나아가는 쪽으로 v) → 평면 */
  readonly at: (u: string, v: string) => P;
  readonly base: string;
  /** 나가는 변 너머로 이어지는 길이 */
  readonly tail?: string;
  readonly when?: string;
}

/** 90° 꺾이는 정사각형 자리. turn = 1이면 평평한 참, 2·3이면 안쪽 모서리에서 갈라지는 돌음단 */
function corner({ name, at, base, tail = '0', when }: Corner): Form[] {
  const out = `-fr - ${tail}`;
  /** 갈라지는 선이 바깥 변에 닿는 점: [선, 마감 두께만큼 뒤의 선]. 안쪽에서는 u = 0의 v */
  const cuts: Record<number, { readonly hit: readonly [string, string]; readonly back: readonly [string, string]; readonly inner: string; readonly side: boolean }> = {
    30: { hit: ['W', 'W*tan(30)'], back: ['W', 'W*tan(30) + fr/cos(30)'], inner: 'fr/cos(30)', side: true },
    45: { hit: ['W', 'W'], back: ['W - fr/cos(45)', 'W'], inner: 'fr/cos(45)', side: false },
    60: { hit: ['W/tan(60)', 'W'], back: ['(W - 2*fr)/tan(60)', 'W'], inner: 'fr/cos(60)', side: false },
  };
  const forms: Form[] = [];
  for (const [steps, angles] of [[1, []], [2, [45]], [3, [30, 60]]] as const) {
    for (let k = 0; k < steps; k++) {
      const on = [when, `turn == ${steps}`].filter(Boolean).map((e) => `(${e})`).join(' and ');
      const top = `(${base} + ${k + 1})*R`;
      const a = k ? cuts[angles[k - 1]!]! : null;
      const b = k < steps - 1 ? cuts[angles[k]!]! : null;
      /** back = 콘크리트 (앞의 선도 마감 두께만큼 뒤로) */
      const area = (back: boolean): P[] => {
        const p: [string, string][] = [];
        // 앞의 선
        if (a) p.push(['0', back ? a.inner : '0'], [...(back ? a.back : a.hit)]);
        else p.push(['0', back ? 'fr' : '0'], ['W', back ? 'fr' : '0']);
        // 바깥 모서리
        if (a ? a.side : true) if (!b || !b.side) p.push(['W', 'W']);
        // 뒤의 선이나 나가는 변
        if (b) p.push([...b.back], ['0', b.inner]);
        else p.push([out, 'W'], [out, '0'], ['0', '0']);
        return p.map(([u, v]) => at(u, v));
      };
      const id = steps === 1 ? '참' : `돌음단 ${steps}-${k + 1}`;
      forms.push({ name: `${name} ${id}`, plane: 'plan', outer: { points: area(true) }, from: `max(0, ${top} - ft - slabT${steps === 1 ? '' : ' - R'})`, to: `${top} - ft`, ...CORE, when: on });
      forms.push({ name: `${name} ${id} 디딤판`, plane: 'plan', outer: { points: area(false) }, from: `${top} - ft`, to: top, ...TREAD, when: `${on} and ft > 0` });
      if (a) forms.push({ name: `${name} ${id} 챌판`, plane: 'plan', outer: { points: ([['0', '0'], [...a.hit], [...a.back], ['0', a.inner]] as [string, string][]).map(([u, v]) => at(u, v)) }, from: `(${base} + ${k})*R`, to: `${top} - ft`, ...TREAD, when: `${on} and fr > 0` });
    }
  }
  return forms;
}

const PARAMS = (turning: boolean, extra: readonly FamilyParam[] = [], surfaces = '0'): FamilyParam[] => [
  len('W', '폭', 1200, HERE), len('T', '디딤판 너비', 270, HERE),
  len('up', '오르는 높이 (0 = 층 높이)', 0, HERE), count('steps', '단수 (0 = 저절로)', 0),
  // 처음 값은 기본 바닥 유형 (슬라브 150, 마감 120)
  len('topS', '위 바닥 구조 두께 (0 = 잇지 않음)', 150, HERE), len('topF', '위 바닥 마감 두께', 120, HERE),
  // 바닥 위에 서는 계단은 이을 것이 없다. 참이나 바닥의 끝에서 시작할 때만 넣는다
  len('botS', '아래 바닥 구조 두께 (0 = 잇지 않음)', 0, HERE), len('botF', '아래 바닥 마감 두께', 0, HERE),
  ...(turning ? [count('before', '꺾이기 전 디딤판 수 (0 = 반으로)', 0), count('turn', '꺾이는 자리 (1 = 참, 2·3 = 돌음단)', 1)] : []),
  ...extra,
  len('H', '전체 높이', 3000, { formula: 'if(up > 0, up, levelH)' }),
  count('n', '정해진 단수', 18, { formula: `max(${turning ? `${surfaces} + 1` : 2}, if(steps > 0, round(steps), ceil(H/maxR - 0.001)))` }),
  // n과 R은 놓은 것마다 다르므로 인스턴스 값: 속성창에서 읽을 수 있다
  len('R', '단높이', 170, { ...HERE, formula: 'H/n' }),
  ...(turning ? [
    count('a', '꺾이기 전 디딤판', 8, { scope: 'type', formula: `min(n - 1 - ${surfaces}, if(before > 0, round(before), floor((n - 1 - ${surfaces})/2)))` }),
    count('b', '꺾인 뒤 디딤판', 8, { scope: 'type', formula: `n - 1 - ${surfaces} - a` }),
  ] : []),
  len('maxR', '단높이 한도', 180), len('slabT', '계단판 두께', 150), len('ft', '디딤판 마감 두께', 30), len('fr', '챌판 마감 두께', 20),
  { key: 'coreMat', name: '계단판 재료', dataType: 'material', scope: 'type', value: '콘크리트' },
  { key: 'stepMat', name: '디딤판과 챌판 재료', dataType: 'material', scope: 'type', value: '일반석재' },
  { key: 'stepFin', name: '디딤판과 챌판 마감색', dataType: 'finish', scope: 'type', value: null },
  ...RAIL_PARAMS,
];
const TYPES: readonly { readonly name: string; readonly values: Readonly<Record<string, number | boolean>> }[] = [{ name: '콘크리트 + 석재 마감', values: {} }, { name: '콘크리트 + 석재 마감, 옆면 난간', values: { hang: true } }, { name: '콘크리트 (마감 없음)', values: { ft: 0, fr: 0 } }];

const START: Way = { plane: 'side', line: (s) => s, back: false, from: '-W/2', to: 'W/2' };
/** 첫 꺾이는 자리: 왼쪽으로 */
const TURN1 = (u: string, v: string): P => [`-W/2 + ${u}`, `a*T + ${v}`];

/** 평면 기호: 걷는 선을 따라 오르는 화살표. 마지막 점이 화살촉이고 way는 그때 나아가는 쪽 */
const arrow = (points: readonly P[], way: readonly [number, number]): FamilyLine[] => {
  const tip = points.at(-1)!;
  const barb = (side: number): P => [`(${tip[0]}) + ${way[0] ? -way[0] * 160 : side * 80}`, `(${tip[1]}) + ${way[1] ? -way[1] * 160 : side * 80}`];
  return [...points.slice(1).map((b, i) => ({ a: points[i]!, b })), { a: tip, b: barb(-1) }, { a: tip, b: barb(1) }];
};

/** ㄷ자: 참 하나로 돌아서는가 (아니면 두 번 꺾인다) */
const HALF = '(turn == 1 and mids == 0)';
const LEFT = '(-W/2 - gap - W)';
const MIDDLE = `a*T + if(${HALF} and landing > 0, landing, W)/2`;

export const STAIR_PRESETS = [
  { name: '곧은 계단', category: 'stair' as const, params: PARAMS(false), forms: flight({ name: '', way: START, base: '0', n: '(n - 1)', last: true }), nested: straightRails, symbol: arrow([[0, 0], [0, '(n - 1)*T']], [0, 1]), types: TYPES },
  {
    name: 'ㄱ자 계단', category: 'stair' as const, params: PARAMS(true, [], 'turn'),
    forms: [
      ...flight({ name: '아래', way: START, base: '0', n: 'a', landing: 'turn == 1' }),
      ...corner({ name: '꺾임', at: TURN1, base: 'a' }),
      ...flight({ name: '위', way: { plane: 'front', line: (s) => `-W/2 - (${s})`, back: true, from: 'a*T', to: 'a*T + W' }, base: 'a + turn', n: 'b', last: true }),
    ],
    nested: cornerRails,
    symbol: arrow([[0, 0], [0, 'a*T + W/2'], ['-W/2 - b*T', 'a*T + W/2']], [-1, 0]),
    types: TYPES,
  },
  {
    name: 'ㄷ자 계단', category: 'stair' as const,
    params: PARAMS(true, [
      len('gap', '두 계단 사이', 100, HERE), len('landing', '참 깊이 (0 = 폭과 같게)', 0, HERE), count('mid', '사이의 디딤판 수', 0),
      count('mids', '사이의 디딤판', 0, { scope: 'type', formula: 'if(gap > 0, round(mid), 0)' }),
      count('turns', '꺾이는 자리의 디딤판', 1, { scope: 'type', formula: 'if(turn == 1 and mids == 0, 1, 2*turn + mids)' }),
    ], 'turns'),
    forms: [
      ...flight({ name: '아래', way: START, base: '0', n: 'a', landing: 'turn == 1' }),
      {
        name: '참', plane: 'plan', ...CORE, when: HALF, from: 'max(0, (a + 1)*R - ft - slabT)', to: '(a + 1)*R - ft',
        outer: { points: ([['-W/2', 'a*T + fr'], ['W/2', 'a*T + fr'], ['W/2', 'a*T + if(landing > 0, landing, W)'], [LEFT, 'a*T + if(landing > 0, landing, W)'], [LEFT, 'a*T - fr'], [`${LEFT} + W`, 'a*T - fr'], [`${LEFT} + W`, 'a*T'], ['-W/2', 'a*T']] as P[]) },
      },
      {
        name: '참 디딤판', plane: 'plan', ...TREAD, when: `${HALF} and ft > 0`, from: '(a + 1)*R - ft', to: '(a + 1)*R',
        outer: { points: ([['-W/2', 'a*T'], ['W/2', 'a*T'], ['W/2', 'a*T + if(landing > 0, landing, W)'], [LEFT, 'a*T + if(landing > 0, landing, W)'], [LEFT, 'a*T - fr'], [`${LEFT} + W`, 'a*T - fr'], [`${LEFT} + W`, 'a*T']] as P[]) },
      },
      ...corner({ name: '첫 꺾임', at: TURN1, base: 'a', tail: 'if(mids > 0, 0, gap)', when: `not ${HALF}` }),
      ...flight({
        name: '사이', base: 'a + turn', n: 'mids', depth: '(gap/max(1, mids))', when: `not ${HALF}`, landing: 'turn == 1',
        way: { plane: 'front', line: (s) => `-W/2 - if(mids > 0, 0, gap) - (${s})`, back: true, from: 'a*T', to: 'a*T + W' },
      }),
      ...corner({ name: '둘째 꺾임', at: (u, v) => [`-W/2 - gap - (${v})`, `a*T + ${u}`], base: 'a + turn + mids', when: `not ${HALF}` }),
      ...flight({ name: '위', way: { plane: 'side', line: (s) => `a*T - (${s})`, back: true, from: LEFT, to: `${LEFT} + W` }, base: 'a + turns', n: 'b', last: true }),
    ],
    nested: halfRails,
    symbol: arrow([[0, 0], [0, MIDDLE], ['-gap - W', MIDDLE], ['-gap - W', '(a - b)*T']], [0, -1]),
    types: TYPES,
  },
] satisfies readonly { name: string; category: 'stair'; params: FamilyParam[]; forms: Form[]; nested: readonly PresetNested[]; symbol: FamilyLine[]; types: readonly { name: string; values: object }[] }[];
