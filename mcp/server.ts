// BIMBLY MCP 서버 (stdio). 클로드 앱이 띄우고, 도구 호출을 브라우저 탭에 전달한다.
// stdout은 MCP 통신에만 쓴다. 기록은 stderr로.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';
import pkg from '../package.json';
import { createDefaultCommands } from '../src/commands/builtin';
import { INSTRUCTIONS, toolList } from '../src/mcp/tools';
import { Hub } from './hub';

// 연결을 받을 웹 버전 주소. 예전 주소는 옮겨 가는 동안 남겨 둔다.
const SITES = ['https://bimbly.org', 'https://pucalee73.github.io'];
const extra = (process.env.OPENBIM_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const port = Number(process.env.OPENBIM_PORT) || undefined;

// 연결 전에는 이 서버를 만들 때의 명령 목록을 보여 준다
const builtin = toolList(createDefaultCommands().list());

const server = new Server({ name: 'openbim-kr', version: pkg.version }, { capabilities: { tools: { listChanged: true } }, instructions: INSTRUCTIONS });
const hub = new Hub({
  port,
  origins: [...SITES, ...extra],
  onTools: () => void server.sendToolListChanged().catch(() => {}),
  log: (m) => console.error(`[openbim-kr] ${m}`),
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (hub.tools ?? builtin) as unknown as Tool[] }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => (await hub.call(params.name, params.arguments ?? {})) as unknown as CallToolResult);

const stop = () => {
  hub.close();
  process.exit(0);
};
server.onclose = stop;
process.stdin.on('end', stop); // 클로드 앱이 닫히면 함께 끝난다
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

await server.connect(new StdioServerTransport());
hub.start();
