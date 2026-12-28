// DOM 도우미. 문구는 textContent로만 넣는다(용어 사전 문구를 HTML로 해석하지 않음).
// SVG 아이콘처럼 코드에 고정된 마크업만 innerHTML을 쓴다.

import { keyOf, shown, t, type TermKey } from '../i18n';

type Attrs = Record<string, string | number | boolean | undefined | ((ev: any) => void)>;
export type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, '').toLowerCase(), v);
    else if (k === 'class') el.className = String(v);
    else if (k === 'text') put(el, 'text', String(v));
    else if (k === 'title' || k === 'placeholder' || k === 'label') put(el, k, String(v));
    else if (k === 'value' && tag === 'input' && attrs.type === undefined) put(el, 'value', String(v));
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (typeof c !== 'string') el.append(c);
    else {
      const node = document.createTextNode('');
      put(node, 'text', c);
      el.append(node);
    }
  }
  return el;
}

// ───────── 언어 바꾸기 (결정사항 2026-12-28 (5)) ─────────
type Slot = 'text' | 'title' | 'placeholder' | 'label' | 'value';
/** 넣은 문구의 원래 모습: 사전의 키거나 모델의 이름. now = 지금 화면에 넣어 둔 문구 */
interface Source {
  readonly key?: TermKey;
  readonly raw: string;
  now: string;
}
const sources = new WeakMap<Node, Partial<Record<Slot, Source>>>();

function write(node: Node, slot: Slot, text: string): void {
  if (slot === 'text') node.textContent = text;
  else {
    (node as Element).setAttribute(slot, text);
    if (slot === 'value') (node as HTMLInputElement).value = text;
  }
}
const read = (node: Node, slot: Slot) => (slot === 'text' ? node.textContent : slot === 'value' ? (node as HTMLInputElement).value : (node as Element).getAttribute(slot));
const textOf = (s: Source) => (s.key ? s.raw.replace(s.raw.trim(), () => t(s.key!)) : shown(s.raw));

function put(node: Node, slot: Slot, raw: string): void {
  const key = slot === 'value' ? undefined : keyOf(raw.trim());
  const now = key ? raw : shown(raw);
  const of = sources.get(node) ?? {};
  of[slot] = { ...(key ? { key } : {}), raw, now };
  sources.set(node, of);
  write(node, slot, now);
}

/** 이미 그려 둔 문구를 지금 언어로 다시 쓴다. 그 뒤에 다른 문구로 바뀐 것은 건드리지 않는다 */
export function retranslate(root: Node): void {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const nodes: Node[] = [];
  for (let n: Node | null = walk.currentNode; n; n = walk.nextNode()) if (sources.has(n)) nodes.push(n);
  for (const n of nodes) {
    for (const [slot, s] of Object.entries(sources.get(n)!) as [Slot, Source][]) {
      if (read(n, slot) !== s.now) continue;
      s.now = textOf(s);
      write(n, slot, s.now);
    }
  }
}

/** 만든 뒤에 툴팁을 붙일 때: 언어를 바꾸면 따라 바뀐다 */
export const setTitle = (el: HTMLElement, text: string): void => put(el, 'title', text);

/** 이름 칸에 저장된 이름을 넣는다 (보이는 것은 화면 언어로) */
export const setNameValue = (el: HTMLInputElement, name: string): void => put(el, 'value', name);

/** 이름 칸의 값. 영어로 보여 준 이름을 고치지 않았으면 저장된 이름을 돌려준다 */
export function nameValue(el: HTMLInputElement): string {
  const s = sources.get(el)?.value;
  return s && el.value === s.now ? s.raw : el.value;
}

/** 고정 SVG 마크업으로 아이콘 노드 만들기 */
export function icon(svg: string): Element {
  const t = document.createElement('template');
  t.innerHTML = svg.trim();
  return t.content.firstElementChild!;
}

/** "[F8] 켜기/끄기" 처럼 대괄호 안을 키 표시(kbd)로 바꾼 문단 */
export function rich(text: string): DocumentFragment {
  const f = document.createDocumentFragment();
  text.split(/(\[[^\]]+\])/).forEach((part) => {
    const m = /^\[([^\]]+)\]$/.exec(part);
    if (m) for (const k of m[1]!.split('+')) f.append(h('kbd', { text: k }));
    else if (part) f.append(part);
  });
  return f;
}
