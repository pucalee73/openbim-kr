// 이 탭을 로컬 MCP 서버(mcp/server.ts)에 연결한다. 사용자가 켰을 때만 접속하고, 끊기면 다시 시도한다.
import { CLOSE_REPLACED, CLOSE_VERSION, LINK_PORT, LINK_PROTOCOL, type PageMessage, type ServerMessage } from '../../mcp/protocol';
import type { ToolDef, ToolResult } from '../../mcp/tools';

export type LinkState = 'off' | 'waiting' | 'on';
export type LinkEnd = 'replaced' | 'version' | 'blocked';

export interface LinkHost {
  readonly tools: readonly ToolDef[];
  call(name: string, args: Readonly<Record<string, unknown>>): Promise<ToolResult>;
  title(): string;
  changed(state: LinkState, end?: LinkEnd): void;
}

const RETRY_MS = 2000;

/** 사용자가 로컬 네트워크 접근을 막아 두었나. 브라우저마다 권한 이름이 달라 아는 것만 묻는다 */
async function denied(): Promise<boolean> {
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      return (await navigator.permissions.query({ name: name as PermissionName })).state === 'denied';
    } catch {
      // 이 브라우저가 모르는 이름
    }
  }
  return false;
}

export class ClaudeLink {
  state: LinkState = 'off';
  private ws: WebSocket | null = null;
  private timer: number | undefined;
  /** 도구는 온 순서대로 하나씩 (앞 명령의 결과 위에 다음 명령) */
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly host: LinkHost,
    private readonly url = `ws://127.0.0.1:${LINK_PORT}/`,
  ) {}

  start(): void {
    if (this.state !== 'off') return;
    this.set('waiting');
    this.open();
  }

  stop(end?: LinkEnd): void {
    window.clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    if (this.state !== 'off') this.set('off', end);
  }

  private set(state: LinkState, end?: LinkEnd): void {
    this.state = state;
    this.host.changed(state, end);
  }

  private open(): void {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    const send = (m: PageMessage) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
    ws.onopen = () => send({ type: 'hello', protocol: LINK_PROTOCOL, title: this.host.title(), tools: this.host.tools });
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      const m = JSON.parse(String(e.data)) as ServerMessage;
      if (m.type === 'welcome') return this.set('on');
      if (m.type !== 'call') return;
      this.queue = this.queue.then(async () => {
        if (this.ws !== ws) return; // 기다리는 사이 연결을 끊었으면 실행하지 않는다
        send({ type: 'result', id: m.id, result: await this.host.call(m.name, m.args) });
      });
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (e.code === CLOSE_REPLACED) return this.stop('replaced');
      if (e.code === CLOSE_VERSION) return this.stop('version');
      if (this.state === 'on') this.set('waiting');
      this.timer = window.setTimeout(() => this.open(), RETRY_MS);
      void denied().then((no) => {
        if (no && this.state === 'waiting') this.host.changed('waiting', 'blocked');
      });
    };
  }
}
