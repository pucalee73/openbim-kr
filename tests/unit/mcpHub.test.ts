import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Hub, NOT_CONNECTED } from '../../mcp/hub';
import { createDefaultCommands } from '../../src/commands/builtin';
import { CLOSE_REPLACED, CLOSE_VERSION } from '../../src/mcp/protocol';
import { toolList, type ToolDef } from '../../src/mcp/tools';

const SITE = 'https://site.example';
const PORT = 47990;
const open: { close(): void }[] = [];
afterEach(async () => {
  for (const c of open.splice(0)) c.close();
  await new Promise((r) => setTimeout(r, 50));
});
const hub = (o: { callTimeout?: number } = {}) => {
  const h = new Hub({ port: PORT, origins: [SITE], onTools: () => {}, log: () => {}, ...o });
  open.push(h);
  h.start();
  return h;
};
const until = async (f: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('시간 초과');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const tool = (name: string): ToolDef => ({ name, description: '', inputSchema: { type: 'object' } });
/** 가짜 탭: 부른 도구 이름을 그대로 답한다 */
const page = async (reply = true, protocol = 1, origin = SITE) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/`, { origin });
  const p = { ws, code: 0 };
  open.push({ close: () => ws.terminate() });
  ws.on('error', () => {});
  ws.on('close', (c) => (p.code = c));
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.type === 'call' && reply) ws.send(JSON.stringify({ type: 'result', id: m.id, result: { content: [{ type: 'text', text: `${m.name}:${m.args.n}` }] } }));
  });
  await new Promise<void>((r) => (ws.on('open', r), ws.on('close', () => r())));
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'hello', protocol, title: 't', tools: [tool('a')] }));
  return p;
};
const says = (r: { content: readonly unknown[] }) => (r.content[0] as { text: string }).text;
/** 포트가 열릴 때까지 */
const listening = (h: Hub) => until(() => !!(h as unknown as { server: unknown }).server);

describe('MCP 도구 목록', () => {
  it('명령 전부 + 읽기 도구, 이름과 스키마가 클로드 규칙에 맞음', () => {
    const list = toolList(createDefaultCommands().list());
    expect(list.map((t) => t.name)).toEqual(expect.arrayContaining(['model_overview', 'view_capture', 'inPlace_create', 'elements_move']));
    expect(new Set(list.map((t) => t.name)).size).toBe(list.length);
    for (const t of list) {
      expect(t.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(t.inputSchema.type).toBe('object');
      for (const k of ['oneOf', 'anyOf', 'allOf']) expect(t.inputSchema).not.toHaveProperty(k);
    }
  });
});

describe('MCP 허브', () => {
  it('탭이 없으면 안내, 있으면 전달. 끊기면 기다리던 호출은 실패', async () => {
    const h = hub();
    await listening(h);
    expect(says(await h.call('a', {}))).toBe(NOT_CONNECTED);
    const p = await page();
    await until(() => !!h.tools);
    expect(h.tools!.map((t) => t.name)).toEqual(['a']);
    expect(await Promise.all([1, 2, 3].map(async (n) => says(await h.call('a', { n }))))).toEqual(['a:1', 'a:2', 'a:3']);
    p.ws.close();
    await until(() => !h.tools);
    await page(false);
    await until(() => !!h.tools);
    const waiting = h.call('a', {});
    open.at(-1)!.close();
    expect((await waiting).isError).toBe(true);
  });

  it('다른 웹사이트와 Origin 없는 접속은 거부', async () => {
    const h = hub();
    await listening(h);
    const evil = await page(true, 1, 'https://evil.example');
    expect(evil.ws.readyState).not.toBe(WebSocket.OPEN);
    const spoof = await page(true, 1, 'https://site.example.evil.example');
    expect(spoof.ws.readyState).not.toBe(WebSocket.OPEN);
    // 브라우저 페이지가 서버끼리의 길(/peer)로 들어오는 것도
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/peer`, { origin: SITE });
    expect(await new Promise((r) => (ws.on('open', () => r('open')), ws.on('error', () => r('error'))))).toBe('error');
    const bare = new WebSocket(`ws://127.0.0.1:${PORT}/`);
    expect(await new Promise((r) => (bare.on('open', () => r('open')), bare.on('error', () => r('error'))))).toBe('error');
    expect(h.tools).toBeNull();
    const local = await page(true, 1, 'http://localhost:5173');
    expect(local.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('나중 탭이 가져가고, 버전이 다르면 끊고, 답이 없으면 시간 초과', async () => {
    const h = hub({ callTimeout: 80 });
    await listening(h);
    const a = await page();
    await until(() => !!h.tools);
    const old = await page(true, 99);
    await until(() => old.code === CLOSE_VERSION);
    expect(says(await h.call('a', { n: 1 }))).toBe('a:1');
    await page(false);
    await until(() => a.code === CLOSE_REPLACED);
    expect(h.tools).not.toBeNull();
    expect(says(await h.call('a', {}))).toContain('시간 안에');
  });

  it('서버가 둘이면 뒤의 서버는 앞의 서버를 거치고, 앞이 끝나면 이어받는다', async () => {
    const h1 = hub();
    await listening(h1);
    const h2 = hub();
    await page();
    await until(() => !!h1.tools && !!h2.tools);
    expect(says(await h2.call('a', { n: 7 }))).toBe('a:7');
    h1.close();
    await until(() => !h2.tools);
    expect((await h2.call('a', {})).isError).toBe(true);
    await listening(h2);
    await page();
    await until(() => !!h2.tools);
    expect(says(await h2.call('a', { n: 8 }))).toBe('a:8');
  });
});
