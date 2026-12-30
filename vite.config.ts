import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { manualDocs } from './src/manual/docs';

// GitHub Pages가 커스텀 도메인 https://bimbly.org/ 의 루트에서 서비스한다.
// 예전 주소 https://pucalee73.github.io/openbim-kr/ 는 GitHub가 새 주소로 넘겨 준다.
export default defineConfig({
  base: '/',
  // acad-ts는 클래스 이름으로 일을 가르는 곳이 있어, 이름을 줄이면 DXF를 쓰지 못한다. 이름을 지켜 묶어 둔 배포본을 쓴다
  resolve: { alias: { '@node-projects/acad-ts': fileURLToPath(new URL('./node_modules/@node-projects/acad-ts/dist/index-min.js', import.meta.url)) } },
  plugins: [
    {
      // 사용법을 웹 문서로도 낸다: bimbly.org/manual.md
      name: 'manual-docs',
      generateBundle() {
        for (const [fileName, source] of Object.entries(manualDocs())) this.emitFile({ type: 'asset', fileName, source });
      },
    },
  ],
  // occt-wasm(OCCT 형상 커널)은 wasm 예외·SIMD·tail call을 쓰는 최신 브라우저용 — 미리 묶지 않고 Worker는 ES 모듈로
  build: { target: 'es2022', sourcemap: true },
  optimizeDeps: { exclude: ['occt-wasm'] },
  worker: { format: 'es' },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/ifc/**/*.test.ts'],
    environment: 'node',
  },
});
