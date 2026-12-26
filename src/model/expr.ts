// 패밀리 수식: 숫자, 이름, + - * / ( ), 비교(> < >= <= == !=), and·or·not, 문자열('왼쪽'), 함수.
// 길이는 mm, 각도는 도. 참·거짓은 비교 결과나 예/아니오 파라미터에서 온다. eval을 쓰지 않는다 (파일은 남이 만든 것일 수 있다).

export type ExprValue = number | string | boolean | null;

export class ExprError extends Error {}

const DEG = Math.PI / 180;
const FUNCTIONS: Readonly<Record<string, { readonly n: number | null; readonly f: (...a: number[]) => number }>> = {
  min: { n: null, f: Math.min },
  max: { n: null, f: Math.max },
  abs: { n: 1, f: Math.abs },
  sqrt: { n: 1, f: Math.sqrt },
  floor: { n: 1, f: Math.floor },
  ceil: { n: 1, f: Math.ceil },
  round: { n: 1, f: Math.round },
  sin: { n: 1, f: (x) => Math.sin(x * DEG) },
  cos: { n: 1, f: (x) => Math.cos(x * DEG) },
  tan: { n: 1, f: (x) => Math.tan(x * DEG) },
};
/** 수식에서 이름으로 쓸 수 없는 말 */
export const RESERVED: readonly string[] = [...Object.keys(FUNCTIONS), 'if', 'and', 'or', 'not', 'true', 'false'];
/** 수식에 쓰는 이름: 글자(한글 포함)나 밑줄로 시작 */
export const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;

type Node =
  | { readonly k: 'lit'; readonly v: ExprValue }
  | { readonly k: 'name'; readonly v: string }
  | { readonly k: 'un'; readonly op: '-' | 'not'; readonly a: Node }
  | { readonly k: 'bin'; readonly op: string; readonly a: Node; readonly b: Node }
  | { readonly k: 'call'; readonly fn: string; readonly args: readonly Node[] };

const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([\p{L}_][\p{L}\p{N}_]*)|'([^']*)'|(>=|<=|==|!=|[-+*/(),<>]))/uy;

function tokens(src: string): { t: 'num' | 'name' | 'str' | 'op' | 'end'; v: string }[] {
  const out: { t: 'num' | 'name' | 'str' | 'op' | 'end'; v: string }[] = [];
  const end = src.trimEnd().length;
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < end) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(src);
    if (!m) throw new ExprError(`알 수 없는 글자: ${src.slice(at).trim().slice(0, 8)}`);
    if (m[1] !== undefined) out.push({ t: 'num', v: m[1] });
    else if (m[2] !== undefined) out.push({ t: 'name', v: m[2] });
    else if (m[3] !== undefined) out.push({ t: 'str', v: m[3] });
    else out.push({ t: 'op', v: m[4]! });
  }
  out.push({ t: 'end', v: '' });
  return out;
}

const LEVELS: readonly (readonly string[])[] = [['or'], ['and'], ['==', '!=', '<', '>', '<=', '>='], ['+', '-'], ['*', '/']];
const MAX_DEPTH = 60;

function parse(src: string): Node {
  if (src.length > 500) throw new ExprError('수식이 너무 김 (500자까지)');
  const ts = tokens(src);
  let i = 0;
  let depth = 0;
  const is = (v: string) => (ts[i]!.t === 'op' || ts[i]!.t === 'name') && ts[i]!.v === v;
  const need = (v: string) => {
    if (!is(v)) throw new ExprError(`'${v}'가 있어야 함`);
    i++;
  };
  const level = (n: number): Node => {
    if (n === LEVELS.length) return unary();
    let a = level(n + 1);
    for (let op = LEVELS[n]!.find(is); op; op = LEVELS[n]!.find(is)) {
      i++;
      a = { k: 'bin', op, a, b: level(n + 1) };
    }
    return a;
  };
  const unary = (): Node => {
    if (++depth > MAX_DEPTH) throw new ExprError('수식이 너무 깊음');
    try {
      if (is('-')) return i++, { k: 'un', op: '-', a: unary() };
      if (is('+')) return i++, unary();
      if (is('not')) return i++, { k: 'un', op: 'not', a: level(2) };
      return atom();
    } finally {
      depth--;
    }
  };
  const atom = (): Node => {
    const x = ts[i++]!;
    if (x.t === 'num') return { k: 'lit', v: Number(x.v) };
    if (x.t === 'str') return { k: 'lit', v: x.v };
    if (x.t === 'op' && x.v === '(') {
      const e = level(0);
      need(')');
      return e;
    }
    if (x.t !== 'name') throw new ExprError(x.t === 'end' ? '수식이 끝나지 않음' : `여기에 올 수 없음: ${x.v}`);
    if (x.v === 'true' || x.v === 'false') return { k: 'lit', v: x.v === 'true' };
    if (!is('(')) {
      if (RESERVED.includes(x.v)) throw new ExprError(`여기에 올 수 없음: ${x.v}`);
      return { k: 'name', v: x.v };
    }
    i++;
    const args: Node[] = [];
    if (!is(')')) {
      args.push(level(0));
      while (is(',')) i++, args.push(level(0));
    }
    need(')');
    const f = FUNCTIONS[x.v];
    if (x.v !== 'if' && !(Object.hasOwn(FUNCTIONS, x.v) && f)) throw new ExprError(`없는 함수: ${x.v}`);
    const want = x.v === 'if' ? 3 : f!.n;
    if (want === null ? !args.length : args.length !== want) throw new ExprError(`${x.v}에는 값이 ${want ?? '하나 이상'}${want === null ? '' : '개'} 있어야 함`);
    return { k: 'call', fn: x.v, args };
  };
  const e = level(0);
  if (ts[i]!.t !== 'end') throw new ExprError(`여기에 올 수 없음: ${ts[i]!.v}`);
  return e;
}

const cache = new Map<string, Node>();
function parsed(src: string): Node {
  let n = cache.get(src);
  if (!n) {
    n = parse(src);
    if (cache.size > 5000) cache.clear();
    cache.set(src, n);
  }
  return n;
}

const num = (v: ExprValue): number => {
  if (typeof v !== 'number') throw new ExprError('숫자가 있어야 할 자리에 다른 값이 있음');
  return v;
};
const bool = (v: ExprValue): boolean => {
  if (typeof v !== 'boolean') throw new ExprError('예/아니오가 있어야 할 자리에 다른 값이 있음');
  return v;
};

export function evaluate(src: string, get: (name: string) => ExprValue): ExprValue {
  const run = (n: Node): ExprValue => {
    if (n.k === 'lit') return n.v;
    if (n.k === 'name') return get(n.v);
    if (n.k === 'un') return n.op === '-' ? -num(run(n.a)) : !bool(run(n.a));
    if (n.k === 'call') {
      if (n.fn === 'if') return run(bool(run(n.args[0]!)) ? n.args[1]! : n.args[2]!);
      return FUNCTIONS[n.fn]!.f(...n.args.map((a) => num(run(a))));
    }
    if (n.op === 'and') return bool(run(n.a)) && bool(run(n.b));
    if (n.op === 'or') return bool(run(n.a)) || bool(run(n.b));
    const [a, b] = [run(n.a), run(n.b)];
    if (n.op === '==') return a === b;
    if (n.op === '!=') return a !== b;
    const [x, y] = [num(a), num(b)];
    switch (n.op) {
      case '+': return x + y;
      case '-': return x - y;
      case '*': return x * y;
      case '/':
        if (y === 0) throw new ExprError('0으로 나눔');
        return x / y;
      case '<': return x < y;
      case '>': return x > y;
      case '<=': return x <= y;
      default: return x >= y;
    }
  };
  const v = run(parsed(src));
  if (typeof v === 'number' && !Number.isFinite(v)) throw new ExprError('값을 계산할 수 없음');
  return v;
}

/** 수식에 나오는 이름들. 읽을 수 없는 수식이면 ExprError */
export function namesIn(src: string): string[] {
  const out = new Set<string>();
  const walk = (n: Node): void => {
    if (n.k === 'name') out.add(n.v);
    else if (n.k === 'un') walk(n.a);
    else if (n.k === 'bin') walk(n.a), walk(n.b);
    else if (n.k === 'call') n.args.forEach(walk);
  };
  walk(parsed(src));
  return [...out];
}
