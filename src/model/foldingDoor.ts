// 접이문: 문짝이 둘씩 접혀 양옆으로 모이는 문 (결정사항 2026-12-28 (9)).
// 문짝 사이의 경첩은 번갈아 바깥 면과 안쪽 면에 있다. 문짝 하나를 벽면에서 open도만큼 돌리면 경첩에서 경첩까지의
// 가로 거리는 p·cos + t·sin이고, 이 자리에서 두 문짝은 겹치지 않는다. 짝수째와 홀수째는 거울 모양이다.
import type { Expr, FamilyForm, FamilyLine, FamilyParam } from './types';

type Form = Omit<FamilyForm, 'id'>;
const len = (key: string, name: string, value: number, more: Partial<FamilyParam> = {}): FamilyParam => ({ key, name, dataType: 'length', scope: 'type', value, ...more });
const num = (key: string, name: string, value: number, more: Partial<FamilyParam> = {}): FamilyParam => ({ key, name, dataType: 'number', scope: 'type', value, ...more });
const mat = (key: string, name: string, value: string): FamilyParam => ({ key, name, dataType: 'material', scope: 'type', value });
const fin = (key: string, name: string): FamilyParam => ({ key, name, dataType: 'finish', scope: 'type', value: null });

/** 문짝 k(왼쪽부터, 그쪽에서 j째)의 옆면 좌표 u(0~p)와 두께 v(0~t) → 평면 */
const at = (k: string, u: string, v: string): readonly [Expr, Expr] => {
  const j = `(${k} - if(${k} < nl, 0, nl))`;
  return [
    `if(${k} < nl, 1, -1)*(-W/2 + frame + 2*c*floor(${j}/2 + 0.5) + cos(180*${j})*((${u})*cos(open) + (${v})*sin(open)))`,
    `pos + if(out, -1, 1)*((${v})*cos(open) - (${u})*sin(open) - t/2)`,
  ];
};
/** 문짝의 부재 하나: 옆면의 범위와 두께의 범위 */
const piece = (name: string, k: string, u: readonly [string, string], v: readonly [string, string], from: string, to: string, more: Partial<Form>): Form => ({
  name, plane: 'plan', outer: { points: [at(k, u[0], v[0]), at(k, u[1], v[0]), at(k, u[1], v[1]), at(k, u[0], v[1])] }, from, to, ...more,
});
const LEAF = { material: 'leafMat', finish: 'leafFin' } as const;
const FRAME = { material: 'frameMat', finish: 'frameFin' } as const;
const THICK = ['0', 't'] as const;
const LOW = 'sillT + 5';
const HIGH = 'H - frame - 5';
const ONE = `floor(i/bars + 0.0001)`;
const SLAT = `(${LOW} + rail + (i - bars*${ONE} + 0.5)*(${HIGH} - ${LOW} - 2*rail)/bars)`.replace(`- ${LOW}`, `- (${LOW})`);

/** 열린 모습: 닫아 둔 문에 문짝마다 선 하나 (기호는 되풀이할 수 없어 스무 짝까지) */
const MAX_LINES = 20;
const symbol: FamilyLine[] = Array.from({ length: MAX_LINES }, (_, k) => {
  const j = `(if(${k} < nl, ${k}, ${k} - nl))`;
  const pt = (d: number): readonly [Expr, Expr] => [
    `if(${k} < nl, 1, -1)*(-W/2 + frame + (${j} + ${d})*p*cos(75))`,
    `pos - if(out, -1, 1)*abs(${j} + ${d} - 2*floor((${j} + ${d})/2))*p*sin(75)`,
  ];
  return { a: pt(0), b: pt(1), when: `swing and open < 1 and ${k} < n` };
});

export const FOLDING_DOOR = {
  name: '접이문', category: 'door' as const,
  params: [
    len('W', '폭', 3600), len('H', '높이', 2200), num('leaves', '문짝 수', 4), num('left', '왼쪽으로 접는 문짝 수', 4),
    num('open', '접은 각도 (0 = 닫힘, 90까지)', 0, { scope: 'instance' }), { key: 'out', name: '바깥으로 접기', dataType: 'boolean', scope: 'type', value: false },
    { key: 'swing', name: '열린 모습 (평면)', dataType: 'boolean', scope: 'instance', value: true },
    num('kind', '문짝의 속 (1 = 유리, 2 = 판, 3 = 가로 살)', 1),
    len('frame', '문틀 폭', 50), len('depth', '문틀 깊이', 100), len('sillT', '문턱 높이', 20), len('posOut', '틀 위치 (구조 바깥선에서)', 0), len('pos', '틀 위치', 0, { formula: 'if(jointOut < wallOut, coreOut, 0) + posOut' }),
    len('t', '문짝 두께', 50), len('rail', '문짝 테 폭', 60), len('glassT', '속 두께', 24), len('pitch', '살 간격', 80), len('slatT', '살 두께', 20),
    num('n', '정해진 문짝 수', 4, { formula: 'max(1, round(leaves))' }), num('nl', '왼쪽 문짝', 4, { formula: 'max(0, min(n, round(left)))' }),
    len('leafW', '문짝 한 짝의 폭 (0 = 닫으면 꼭 맞게)', 0), len('p', '문짝 폭', 875, { formula: 'if(leafW > 0, leafW, (W - 2*frame)/n)' }), len('c', '접은 문짝의 간격', 875, { formula: 'p*cos(open) + t*sin(open)' }),
    num('bars', '문짝마다 살', 1, { formula: `max(1, floor((H - frame - sillT - 10 - 2*rail)/pitch))` }),
    mat('frameMat', '문틀 재료', '철재'), fin('frameFin', '문틀 마감색'), mat('leafMat', '문짝 재료', '철재'), fin('leafFin', '문짝 마감색'), mat('glassMat', '유리 재료', '유리'),
  ] as FamilyParam[],
  forms: [
    { name: '문틀', plane: 'front', outer: { points: [['-W/2', 0], ['-W/2 + frame', 0], ['-W/2 + frame', 'H - frame'], ['W/2 - frame', 'H - frame'], ['W/2 - frame', 0], ['W/2', 0], ['W/2', 'H'], ['-W/2', 'H']] }, from: 'pos - depth/2', to: 'pos + depth/2', ...FRAME },
    { name: '문턱', plane: 'front', outer: { rect: ['-W/2 + frame', 0, 'W/2 - frame', 'sillT'] }, from: 'pos - depth/2', to: 'pos + depth/2', ...FRAME, when: 'sillT > 0' },
    piece('문짝 테 (세로 1)', 'i', ['0', 'rail'], THICK, LOW, HIGH, { ...LEAF, when: 'kind != 2', repeat: { count: 'n' } }),
    piece('문짝 테 (세로 2)', 'i', ['p - rail', 'p'], THICK, LOW, HIGH, { ...LEAF, when: 'kind != 2', repeat: { count: 'n' } }),
    piece('문짝 테 (아래)', 'i', ['rail', 'p - rail'], THICK, LOW, `${LOW} + rail`, { ...LEAF, when: 'kind != 2', repeat: { count: 'n' } }),
    piece('문짝 테 (위)', 'i', ['rail', 'p - rail'], THICK, `${HIGH} - rail`, HIGH, { ...LEAF, when: 'kind != 2', repeat: { count: 'n' } }),
    piece('문짝 유리', 'i', ['rail', 'p - rail'], ['t/2 - glassT/2', 't/2 + glassT/2'], `${LOW} + rail`, `${HIGH} - rail`, { material: 'glassMat', when: 'kind == 1', repeat: { count: 'n' } }),
    piece('문짝 판', 'i', ['0', 'p'], THICK, LOW, HIGH, { ...LEAF, when: 'kind == 2', repeat: { count: 'n' } }),
    piece('문짝 살', ONE, ['rail', 'p - rail'], ['t/2 - glassT/2', 't/2 + glassT/2'], `${SLAT} - slatT/2`, `${SLAT} + slatT/2`, { ...LEAF, when: 'kind == 3', repeat: { count: 'if(kind == 3, n*bars, 0)' } }),
  ] as Form[],
  symbol,
  types: ([
    { name: '네 짝 3600 × 2200', values: { W: 3600, H: 2200, leaves: 4, left: 4 } },
    { name: '여덟 짝 6000 × 2400 (양쪽으로)', values: { W: 6000, H: 2400, leaves: 8, left: 4 } },
    { name: '가로 살 덧문 여섯 짝 4000 × 2400', values: { W: 4000, H: 2400, leaves: 6, left: 6, out: true, kind: 3 } },
  ] as { name: string; values: Record<string, number | boolean> }[]),
};
