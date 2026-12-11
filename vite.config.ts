import { defineConfig } from 'vitest/config';

// GitHub Pages는 https://pucalee73.github.io/openbim-kr/ 아래에서 서비스된다.
export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/openbim-kr/' : '/',
  build: { target: 'es2022', sourcemap: true },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/ifc/**/*.test.ts'],
    environment: 'node',
  },
});
