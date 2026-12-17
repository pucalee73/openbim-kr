// DOM 도우미. 문구는 textContent로만 넣는다(용어 사전 문구를 HTML로 해석하지 않음).
// SVG 아이콘처럼 코드에 고정된 마크업만 innerHTML을 쓴다.

type Attrs = Record<string, string | number | boolean | undefined | ((ev: any) => void)>;
export type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, '').toLowerCase(), v);
    else if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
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
