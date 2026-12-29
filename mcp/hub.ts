// 브라우저 탭과 이어 주는 로컬 WebSocket 허브.
//
// - 이 컴퓨터(127.0.0.1)에서만 받고, 브라우저는 허용한 주소의 페이지만 받는다(다른 웹사이트가 접속하지 못하게).
// - 클로드 앱이 서버를 여러 개 띄울 수 있다. 먼저 뜬 서버가 포트를 잡고, 나머지는 그 서버를 거쳐(peer) 같은 탭을 쓴다.
//   먼저 뜬 서버가 끝나면 남은 서버 가운데 하나가 포트를 이어받는다.
import type { IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { CLOSE_REPLACED, CLOSE_VERSION, LINK_PORT, LINK_PROTOCOL, type PageMessage, type ServerMessage } from '../src/mcp/protocol';
import type { ToolDef, ToolResult } from '../src/mcp/tools';

type Args = Readonly<Record<string, unknown>>;

/** 서버 → 거쳐 가는 서버(peer) */
type PeerDown = { type: 'page'; tools: readonly ToolDef[] | null } | { type: 'result'; id: number; result: ToolResult };
/** 거쳐 가는 서버(peer) → 서버 */
type PeerUp = { type: 'call'; id: number; name: string; args: Args };

export const NOT_CONNECTED =
  'BIMBLY가 연결되어 있지 않음. 사용자에게 부탁할 것: Chrome에서 https://bimbly.org 를 열고 오른쪽 위 [클로드 연결] → [연결]. 브라우저가 로컬 네트워크(이 기기) 접근을 물으면 허용. 사용법만 묻는 것이면 https://bimbly.org/manual.md 를 읽고 답할 수 있음.';

export const errorResult = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PEER_PATH = '/peer';

export interface HubOptions {
  readonly port?: number;
  /** 접속을 받을 페이지 주소 (로컬 개발 서버는 늘 받음) */
  readonly origins: readonly string[];
  readonly callTimeout?: number;
  readonly onTools: (tools: readonly ToolDef[] | null) => void;
  readonly log: (message: string) => void;
}

interface Pending {
  readonly done: (r: ToolResult) => void;
  readonly timer: NodeJS.Timeout;
}

export class Hub {
  private server: WebSocketServer | null = null;
  /** 연결된 탭 (포트를 잡은 서버) */
  private page: WebSocket | null = null;
  /** 포트를 잡은 다른 서버 (거쳐 가는 서버) */
  private upstream: WebSocket | null = null;
  private readonly peers = new Set<WebSocket>();
  private readonly pending = new Map<number, Pending>();
  private seq = 0;
  private closed = false;
  private retry: NodeJS.Timeout | undefined;
  /** 연결된 탭이 알려 준 도구. 연결 안 됐으면 null */
  tools: readonly ToolDef[] | null = null;

  constructor(private readonly options: HubOptions) {}

  private get port(): number {
    return this.options.port ?? LINK_PORT;
  }

  start(): void {
    if (this.closed) return;
    const server = new WebSocketServer({
      host: '127.0.0.1',
      port: this.port,
      maxPayload: 64 * 1024 * 1024,
      verifyClient: ({ req }: { req: IncomingMessage }) => this.allowed(req),
    });
    server.on('listening', () => {
      this.server = server;
      this.options.log(`브라우저를 기다리는 중 (127.0.0.1:${this.port})`);
    });
    server.on('connection', (ws, req) => (req.url === PEER_PATH ? this.acceptPeer(ws) : this.acceptPage(ws)));
    server.on('error', (e: NodeJS.ErrnoException) => {
      if (this.server === server) return this.options.log(`서버 오류: ${e.message}`);
      if (e.code === 'EADDRINUSE') this.joinPeer();
      else {
        this.options.log(`포트를 열 수 없음: ${e.message}`);
        this.again();
      }
    });
  }

  /** 브라우저는 Origin을 속일 수 없다. Origin이 없으면 브라우저가 아니므로 다른 서버의 길(/peer)만 */
  private allowed(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (origin === undefined) return req.url === PEER_PATH;
    return req.url !== PEER_PATH && (LOCAL.test(origin) || this.options.origins.includes(origin));
  }

  private again(): void {
    if (this.closed) return;
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.start(), 200 + Math.random() * 600);
  }

  private setTools(tools: readonly ToolDef[] | null): void {
    this.tools = tools;
    for (const p of this.peers) send(p, { type: 'page', tools } satisfies PeerDown);
    this.options.onTools(tools);
  }

  // ── 탭 ──
  private acceptPage(ws: WebSocket): void {
    ws.on('error', () => ws.terminate());
    ws.on('message', (raw) => {
      const m = parse<PageMessage>(raw);
      if (m?.type === 'hello') {
        if (m.protocol !== LINK_PROTOCOL || !Array.isArray(m.tools)) return ws.close(CLOSE_VERSION);
        // 탭은 하나만: 나중에 연결한 탭이 가져간다
        const old = this.page;
        this.page = ws;
        if (old && old !== ws) {
          this.failAll('다른 탭이 연결을 가져가 결과를 받지 못함');
          old.close(CLOSE_REPLACED);
        }
        send(ws, { type: 'welcome' } satisfies ServerMessage);
        this.options.log(`연결됨: ${m.title}`);
        this.setTools(m.tools);
      } else if (m?.type === 'result' && ws === this.page) this.settle(m.id, m.result);
    });
    ws.on('close', () => {
      if (this.page !== ws) return;
      this.page = null;
      this.failAll('브라우저 연결이 끊겨 결과를 받지 못함. 모델이 바뀌었는지 model_overview로 확인할 것');
      this.options.log('브라우저 연결이 끊김');
      this.setTools(null);
    });
  }

  // ── 다른 서버 ──
  private acceptPeer(ws: WebSocket): void {
    this.peers.add(ws);
    ws.on('error', () => ws.terminate());
    ws.on('close', () => this.peers.delete(ws));
    ws.on('message', (raw) => {
      const m = parse<PeerUp>(raw);
      if (m?.type === 'call') void this.call(m.name, m.args).then((result) => send(ws, { type: 'result', id: m.id, result } satisfies PeerDown));
    });
    send(ws, { type: 'page', tools: this.tools } satisfies PeerDown);
  }

  private joinPeer(): void {
    const ws = new WebSocket(`ws://127.0.0.1:${this.port}${PEER_PATH}`, { maxPayload: 64 * 1024 * 1024 });
    ws.on('open', () => {
      this.upstream = ws;
      this.options.log('이미 떠 있는 서버를 거쳐 연결함');
    });
    ws.on('message', (raw) => {
      const m = parse<PeerDown>(raw);
      if (m?.type === 'page') this.setTools(m.tools);
      else if (m?.type === 'result') this.settle(m.id, m.result);
    });
    ws.on('error', (e) => this.options.log(`포트 ${this.port}를 다른 프로그램이 쓰는 중일 수 있음: ${e.message}`));
    ws.on('close', () => {
      this.upstream = null;
      this.failAll('연결이 끊겨 결과를 받지 못함. 모델이 바뀌었는지 model_overview로 확인할 것');
      if (this.tools) this.setTools(null);
      this.again();
    });
  }

  // ── 호출 ──
  call(name: string, args: Args): Promise<ToolResult> {
    const to = this.page ?? (this.tools ? this.upstream : null);
    if (!to) return Promise.resolve(errorResult(NOT_CONNECTED));
    const id = ++this.seq;
    return new Promise((done) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        done(errorResult('시간 안에 답이 없음. 브라우저 탭이 멈췄거나 계산이 오래 걸리는 중. model_overview로 상태를 확인할 것'));
      }, this.options.callTimeout ?? 90_000);
      this.pending.set(id, { done, timer });
      send(to, { type: 'call', id, name, args } satisfies ServerMessage);
    });
  }

  private settle(id: number, result: ToolResult): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    p.done(result);
  }

  private failAll(message: string): void {
    for (const id of [...this.pending.keys()]) this.settle(id, errorResult(message));
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.retry);
    this.failAll('서버를 닫음');
    this.upstream?.terminate();
    for (const c of this.server?.clients ?? []) c.terminate();
    this.server?.close();
  }
}

function send(ws: WebSocket, m: object): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
}

function parse<T>(raw: unknown): T | null {
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return null;
  }
}
