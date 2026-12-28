// 용어 사전: 모든 UI 문구는 이 모듈을 거친다 (결정사항 2026-12-28 (5)).
// 한국어는 레빗 한국어판, 영어는 레빗 영어판의 말을 따른다. IFC 이름은 툴팁 등에 함께 보여 준다.
// 모델에 저장하는 이름은 화면 언어와 상관없이 늘 한국어 기본 이름이다. 영어 화면에서는 보일 때만 옮긴다(shown).
import terms from './terms.ko.json';
import english from './terms.en.json';
import names from './names.en.json';
import errors from './errors.en.json';

export interface Term {
  /** 화면에 보이는 한국어 용어 */
  label: string;
  /** 대응하는 IFC 엔티티 이름 (있을 때만) */
  ifc?: string;
}

const dictionary: Record<string, Term> = terms;
const en: Record<string, string> = english;

export type TermKey = keyof typeof terms;
export type Lang = 'ko' | 'en';

const LANG_KEY = 'openbim-kr.lang';
let current: Lang = 'ko';
try {
  if (globalThis.localStorage?.getItem(LANG_KEY) === 'en') current = 'en';
} catch {
  // 저장소를 못 쓰는 브라우저: 늘 한국어로 시작
}

export const lang = (): Lang => current;

export function setLang(next: Lang): void {
  current = next;
  issued.clear();
  try {
    globalThis.localStorage?.setItem(LANG_KEY, next);
  } catch {
    // 이번에만 바뀐다
  }
}

/** 최근에 내준 문구 → 키. 화면에 넣은 문구를 언어를 바꿀 때 다시 찾는 데 쓴다 (ui/dom.ts) */
const issued = new Map<string, TermKey>();
export const keyOf = (text: string): TermKey | undefined => issued.get(text);

/** 화면 용어를 돌려준다. 사전에 없는 키는 개발 중 바로 보이도록 키 자체를 표시한다. */
export function t(key: TermKey): string {
  const s = current === 'en' ? (en[key] ?? dictionary[key]?.label) : dictionary[key]?.label;
  if (s === undefined) return `⟦${key}⟧`;
  issued.set(s, key);
  return s;
}

const fill = (s: string, vars: Readonly<Record<string, string | number>>, map: (v: string) => string) =>
  s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? map(String(vars[k])) : m));

/** 자리 표시자 채우기: "높이 {h}" + { h: 3000 } → "높이 3000". 이름은 화면 언어로 옮긴다 */
export function tf(key: TermKey, vars: Readonly<Record<string, string | number>>): string {
  return fill(t(key), vars, shown);
}

/** 모델에 저장하는 이름을 지을 때: 화면 언어와 상관없이 한국어 */
export const stored = (key: TermKey): string => dictionary[key]?.label ?? `⟦${key}⟧`;
export const storedf = (key: TermKey, vars: Readonly<Record<string, string | number>>): string => fill(stored(key), vars, (v) => v);

/** 툴팁용: "레벨 (IfcBuildingStorey)" 형태 */
export function tWithIfc(key: TermKey): string {
  const term = dictionary[key];
  if (!term) return `⟦${key}⟧`;
  return term.ifc ? `${t(key)} (${term.ifc})` : t(key);
}

export function allTerms(): Readonly<Record<string, Term>> {
  return dictionary;
}

// ───────── 모델에 저장된 이름을 영어로 보이기 ─────────

const HANGUL = /[가-힣]/;
/** 프로그램이 짓는 이름의 틀 */
const NAME_KEYS: readonly TermKey[] = [
  'level.defaultName', 'view.sectionName', 'view.elevationName', 'view.cameraName', 'refPlane.nameTilted', 'refPlane.name', 'explode.holeName', 'family.new.name', 'wallType.copyName', 'family.void.deep',
];
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let words: Map<string, string> | null = null;
let shapes: { re: RegExp; to: string }[] = [];

function prepare(): Map<string, string> {
  words = new Map(Object.entries(names));
  for (const [k, v] of Object.entries(dictionary)) if (HANGUL.test(v.label) && !v.label.includes('{') && !words.has(v.label) && en[k]) words.set(v.label, en[k]);
  shapes = NAME_KEYS.map((k) => ({ re: new RegExp(`^${escapeRe(dictionary[k]!.label).replace(/\\\{\w+\\\}/, '(.+)')}$`), to: en[k]! }));
  return words;
}

function english1(name: string): string | null {
  const w = words ?? prepare();
  const hit = w.get(name);
  if (hit !== undefined) return hit;
  const part = (s: string) => (HANGUL.test(s) ? english1(s) : s);
  for (const { re, to } of shapes) {
    const v = re.exec(name)?.[1];
    const x = v === undefined ? null : part(v);
    if (x !== null) return to.replace(/\{\w+\}/, () => x);
  }
  for (const sep of [' · ', ', ', ' - ', ' + ', ' : ', ' ']) {
    if (!name.includes(sep)) continue;
    // 빈칸으로 나눈 것은 뒤가 번호일 때만 (벽 3)
    if (sep === ' ' && !/ \(?[\d.]+\)?$/.test(name)) continue;
    const at = sep === ' ' ? name.lastIndexOf(' ') : -1;
    const xs = (sep === ' ' ? [name.slice(0, at), name.slice(at + 1)] : name.split(sep)).map(part);
    if (xs.every((x) => x !== null)) return xs.join(sep);
  }
  return null;
}

/** 모델의 이름을 화면 언어로. 프로그램이 지은 이름만 옮기고, 사용자가 붙인 이름은 그대로 둔다 */
export function shown(name: string): string {
  return current === 'ko' || !HANGUL.test(name) ? name : (english1(name) ?? name);
}

// ───────── 거부·검증 메시지 ─────────

/** 패밀리 편집기의 메시지: 어느 이름이 문제인지가 중요해서 틀째로 옮긴다 */
const MESSAGES: readonly (readonly [RegExp, string])[] = [
  [/^알 수 없는 글자: (.+)$/, 'Unknown character: $1'],
  [/^수식이 너무 김.*$/, 'The formula is too long (max 500 characters)'],
  [/^'(.+)'가 있어야 함$/, "Expected '$1'"],
  [/^수식이 너무 깊음$/, 'The formula is nested too deeply'],
  [/^수식이 끝나지 않음$/, 'The formula is incomplete'],
  [/^여기에 올 수 없음: (.+)$/, 'Not allowed here: $1'],
  [/^없는 함수: (.+)$/, 'Unknown function: $1'],
  [/^(\w+)에는 값이 하나 이상 있어야 함$/, '$1 needs at least one value'],
  [/^(\w+)에는 값이 (\d+)개 있어야 함$/, '$1 needs $2 value(s)'],
  [/^숫자가 있어야 할 자리에 다른 값이 있음$/, 'A number is expected here'],
  [/^예\/아니오가 있어야 할 자리에 다른 값이 있음$/, 'A yes/no value is expected here'],
  [/^0으로 나눔$/, 'Division by zero'],
  [/^값을 계산할 수 없음$/, 'The value cannot be computed'],
  [/^없는 파라미터: (.+)$/, 'Unknown parameter: $1'],
  [/^수식이 서로 물고 돎: (.+)$/, 'Circular formula: $1'],
  [/^수식의 결과가 자료형과 맞지 않음$/, 'the formula result does not fit the data type'],
  [/^숫자가 아님: (.+)$/, 'Not a number: $1'],
  [/^보이는 조건이 예\/아니오가 아님: (.+)$/, 'The visibility condition is not yes/no: $1'],
  [/^되풀이가 너무 많음: (\d+)개 \((\d+)개까지\)$/, 'Too many repeats: $1 (max $2)'],
  [/^사각형의 크기가 0 이하$/, 'The rectangle size is 0 or less'],
  [/^크기가 1 mm 미만$/, 'The size is under 1 mm'],
  [/^밀어낸 길이가 0$/, 'The extrusion length is 0'],
  [/^넘겨준 값이 자료형과 맞지 않음$/, 'the passed value does not fit the data type'],
  [/^수식에서 쓸 수 없는 이름: (.+)$/, 'This name cannot be used in formulas: $1'],
  [/^같은 수식 이름의 파라미터가 있음: (.+)$/, 'A parameter with this formula name exists: $1'],
  [/^파라미터 이름이 비어 있음$/, 'The parameter name is empty'],
  [/^같은 이름의 파라미터가 있음: (.+)$/, 'A parameter with this name exists: $1'],
  [/^값이 자료형과 맞지 않음$/, 'the value does not fit the data type'],
  [/^재료와 마감색에는 수식을 쓸 수 없음$/, 'materials and finish colors cannot use formulas'],
  [/^형상 이름이 비어 있음$/, 'The form name is empty'],
  [/^안에 든 패밀리의 이름이 비어 있음$/, 'The nested family name is empty'],
  [/^안에 든 패밀리의 이름이 겹침: (.+)$/, 'Nested family names must differ: $1'],
  [/^패밀리는 (\d+)겹까지만 넣을 수 있음: (.+)$/, 'Families can be nested up to $1 levels: $2'],
  [/^경로의 점이 2개 미만$/, 'the path needs at least 2 points'],
  [/^수식으로 정해지는 값$/, 'this value is set by a formula'],
  [/^없는 (?:재료|마감색) 파라미터: (.+)$/, 'unknown material or finish color parameter: $1'],
];

/** 사용자에게 보이는 오류 문구 */
export function errorText(message: string, code?: string): string {
  if (current === 'ko' || !HANGUL.test(message)) return message;
  const one = (s: string): string | null => {
    if (!HANGUL.test(s)) return s;
    for (const [re, to] of MESSAGES) {
      const m = re.exec(s);
      if (m) return to.replace(/\$(\d)/g, (_, i: string) => shown(m[Number(i)] ?? ''));
    }
    return null;
  };
  const whole = one(message);
  if (whole) return whole;
  // "이름: 까닭", "패밀리 이름 유형 이름 - 까닭"
  for (const sep of [' - ', ': ']) {
    const at = message.indexOf(sep);
    const tail = at < 0 ? null : errorTail(message.slice(at + sep.length), one);
    if (tail) return `${shown(message.slice(0, at))}${sep}${tail}`;
  }
  return (errors as Record<string, string>)[code ?? ''] ?? 'This could not be done. Check the values and try again';
}

function errorTail(s: string, one: (s: string) => string | null): string | null {
  const x = one(s);
  if (x) return x;
  const at = s.indexOf(': ');
  const tail = at < 0 ? null : one(s.slice(at + 2));
  return tail && `${shown(s.slice(0, at))}: ${tail}`;
}
