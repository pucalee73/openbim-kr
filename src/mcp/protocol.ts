// 브라우저 탭 ↔ 로컬 MCP 서버 사이의 약속 (WebSocket, JSON).
//
//   클로드 ──stdio(MCP)── mcp/server.ts ──ws://127.0.0.1── 브라우저 탭
//
// 도구 목록은 탭이 접속할 때 알려 준다. 서버는 전달만 하므로, 프로그램에 명령이 늘어도 서버를 다시 설치할 필요가 없다.
import type { ToolDef, ToolResult } from './tools';

export const LINK_PORT = 47620;
export const LINK_PROTOCOL = 1;
/** 다른 탭이 연결을 가져갔을 때의 종료 코드. 이 탭은 다시 접속하지 않는다 */
export const CLOSE_REPLACED = 4001;
/** 프로토콜 버전이 맞지 않음 */
export const CLOSE_VERSION = 4002;

/** 탭 → 서버 */
export type PageMessage =
  | { readonly type: 'hello'; readonly protocol: number; readonly title: string; readonly tools: readonly ToolDef[] }
  | { readonly type: 'result'; readonly id: number; readonly result: ToolResult };

/** 서버 → 탭 */
export type ServerMessage =
  | { readonly type: 'welcome' }
  | { readonly type: 'call'; readonly id: number; readonly name: string; readonly args: Readonly<Record<string, unknown>> };
