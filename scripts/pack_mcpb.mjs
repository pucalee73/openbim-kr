// 묶은 MCP 서버 + manifest.json → dist/openbim-kr.mcpb (클로드 데스크톱 확장 프로그램, zip)
import { readFileSync, writeFileSync } from 'node:fs';
import JSZip from 'jszip';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const manifest = { ...JSON.parse(read('mcp/manifest.json')), version: JSON.parse(read('package.json')).version };
const zip = new JSZip();
const json = `${JSON.stringify(manifest, null, 2)}\n`;
zip.file('manifest.json', json);
zip.file('server/index.mjs', read('dist-mcp/server/index.mjs'));
zip.file('LICENSE', read('LICENSE'));
writeFileSync(new URL('../dist-mcp/manifest.json', import.meta.url), json);
const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
writeFileSync(new URL('../dist/openbim-kr.mcpb', import.meta.url), data);
console.log(`dist/openbim-kr.mcpb ${(data.length / 1024).toFixed(0)} kB`);
