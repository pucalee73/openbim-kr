import { defineConfig } from 'vitest/config';

// GitHub Pages는 https://pucalee73.github.io/openbim-kr/ 아래에서 서비스된다.
export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/openbim-kr/' : '/',
  // occt-wasm(OCCT 형상 커널)은 wasm 예외·SIMD·tail call을 쓰는 최신 브라우저용 — 미리 묶지 않고 Worker는 ES 모듈로
  build: { target: 'es2022', sourcemap: true },
  optimizeDeps: { exclude: ['occt-wasm'] },
  worker: { format: 'es' },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/ifc/**/*.test.ts'],
    environment: 'node',
  },
});
