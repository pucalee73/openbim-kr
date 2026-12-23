import { defineConfig } from 'vite';

// MCP 서버를 의존 패키지까지 한 파일로 묶는다 (클로드 데스크톱 확장 프로그램에 넣을 용도)
export default defineConfig({
  publicDir: false,
  // ws의 선택 의존 패키지(네이티브)는 쓰지 않는다. 묶으면 빈 모듈이 들어가 첫 메시지에서 서버가 죽는다
  define: { 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' },
  ssr: { noExternal: true },
  build: {
    ssr: 'mcp/server.ts',
    outDir: 'dist-mcp/server',
    emptyOutDir: true,
    target: 'node18',
    rollupOptions: { output: { entryFileNames: 'index.mjs', format: 'es', inlineDynamicImports: true } },
  },
});
