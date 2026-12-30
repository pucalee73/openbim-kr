import { copyFileSync, readFileSync } from 'node:fs';
import { SkpFile, worldPositions } from 'openskp';
import { expect, test, type Page } from '@playwright/test';

// DWG·SKP 내보내기 (결정사항 2026-12-30 (2))
const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };
const shot = async (page: Page, name: string) => { await press(page, 'zf'); await page.waitForTimeout(600); await page.screenshot({ path: `test-results/export-${name}.png` }); };
/** 내려받아 test-results에 둔다 */
const save = async (page: Page, kind: 'dwg' | 'skp', name: string, format?: string): Promise<Buffer> => {
  await page.getByTestId('rb-export').click();
  await expect(page.getByTestId('export-format')).toHaveValue(kind === 'skp' ? 'skp' : 'dwg2010'); // 도면 뷰는 DWG, 3D는 SKP부터
  if (format) await page.getByTestId('export-format').selectOption(format);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-save').click()]);
  await expect(page.getByTestId('export-dialog')).toBeHidden();
  expect(dl.suggestedFilename()).toMatch(new RegExp(`\\.${format?.startsWith('dxf') ? 'dxf' : kind}$`));
  const to = `test-results/${name}`;
  copyFileSync(await dl.path(), to);
  return readFileSync(to);
};

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && /내보내기|Error/.test(m.text()) && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

/** 이층집: 외벽, 칸막이, 바닥, 창, 문, 계단, 둥근 기둥, 책장, 단면도와 치수 */
const house = (page: Page) => app(page, (o) => {
  const q = () => o.store.query();
  const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(command + JSON.stringify(r)); return r.result; };
  const l = q().levels()[0].id;
  const up = run('level.create', { elevation: 3300, name: '2층' }).levelId;
  const type = (cls: string, name: string) => q().all('type').find((t: any) => t.ifcClass === cls && t.name.startsWith(name)).id;
  const family = (name: string) => q().familyTypes(q().families().find((f: any) => f.name === name).id)[0].id;
  const c = [[0, 0], [0, 6000], [9000, 6000], [9000, 0]];
  const walls = run('wall.create', { levelId: l, typeId: type('IfcWallType', '외벽'), topLevelId: up, lines: c.map((a, i) => ({ a, b: c[(i + 1) % 4] })) }).elementIds;
  const [part] = run('wall.create', { levelId: l, typeId: type('IfcWallType', '칸막이'), topLevelId: up, lines: [{ a: [5000, 0], b: [5000, 6000] }] }).elementIds;
  run('opening.place', { hostId: walls[3], typeId: family('고정창'), at: [2500, 0] });
  run('opening.place', { hostId: walls[1], typeId: family('고정창'), at: [7000, 6000] });
  run('opening.place', { hostId: part, typeId: family('외여닫이문'), at: [5000, 1500] });
  const slab = type('IfcSlabType', '');
  for (const levelId of [l, up]) run('floor.create', { levelId, typeId: slab, profiles: [{ profile: [[-100, -100], [9100, -100], [9100, 6100], [-100, 6100]], ...(levelId === up ? { holes: [{ profile: [[600, 700], [1700, 700], [1700, 5500], [600, 5500]] }] } : {}) }] });
  run('component.place', { typeId: family('곧은 계단'), levelId: l, at: [1150, 800] });
  run('component.place', { typeId: family('책장'), levelId: l, at: [7500, 1000] });
  run('extrusion.create', { levelId: l, profile: [[3200, 3000], [3600, 3000]], arcs: [{ edge: 0, mid: [3400, 2800] }, { edge: 1, mid: [3400, 3200] }], height: 2800 });
  const plan = q().views().find((v: any) => v.viewType === 'plan' && v.levelId === l).id;
  run('dimension.create', { viewId: plan, typeId: q().all('dimensionType')[0].id, refs: [{ kind: 'point', at: [0, 0] }, { kind: 'point', at: [5000, 0] }, { kind: 'point', at: [9000, 0] }], dir: [1, 0], through: [3000, -1500] });
  run('view.create', { viewType: 'section', name: '가-가', line: [[-1000, 1500], [10000, 1500]], depth: 8000 });
});

test('평면도·단면도·입면도를 DWG로, 3D를 SKP로 내보낸다', async ({ page }) => {
  test.setTimeout(180_000);
  await page.getByTestId('rb-export').click();
  await expect(page.getByTestId('toast')).toContainText('보이는 요소가 없습니다');
  await house(page);
  await app(page, (o) => o.app.whenDrawn(60_000));
  // 3D에서는 DWG로 저장할 수 없다
  await page.getByTestId('rb-export').click();
  await page.getByTestId('export-format').selectOption('dwg2010');
  await expect(page.getByTestId('export-note')).toContainText('평면도, 단면도, 입면도');
  await expect(page.getByTestId('export-save')).toBeDisabled();
  await page.screenshot({ path: 'test-results/export-dialog.png' });
  await page.getByTestId('export-close').click();
  await shot(page, '3d');
  const skp = await save(page, 'skp', 'house.skp');
  // 다시 읽은 솔리드의 부피 = 화면의 메시의 부피 (면이 빠지거나 뒤집히면 어긋난다)
  const mesh = await app(page, (o) => o.app.modelView.shownItems().reduce((sum: number, it: any) => {
    for (const c of it.cuts) if (c.finish !== 'air') for (let i = c.start; i < c.start + c.count; i += 3) {
      const [a, b, d] = [0, 1, 2].map((k) => { const j = (it.index ? it.index[i + k] : i + k) * 3; return [it.pos[j], it.pos[j + 1], it.pos[j + 2] + it.z]; }) as any;
      sum += (a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0])) / 6e9;
    }
    return sum;
  }, 0));
  const scene = new SkpFile(new Uint8Array(skp)).buildScene({ frontSideOnly: true });
  let vol = 0;
  for (const g of scene.surfacePrimitives ?? scene.glbPrimitives) {
    const p = worldPositions(g);
    for (let i = 0; i + 2 < g.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => Array.from(p.slice(g.indices[i + k]! * 3, g.indices[i + k]! * 3 + 3))) as [number[], number[], number[]];
      vol += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
    }
  }
  expect(mesh).toBeGreaterThan(20);
  expect(Math.abs(vol - mesh)).toBeLessThan(mesh * 0.001);
  await page.getByTestId('browser-view-레벨 1').click();
  await shot(page, 'plan');
  expect((await save(page, 'dwg', 'plan.dwg')).subarray(0, 6).toString()).toBe('AC1024');
  expect((await save(page, 'dwg', 'plan2000.dwg', 'dwg2000')).subarray(0, 6).toString()).toBe('AC1015');
  expect((await save(page, 'dwg', 'plan2018.dwg', 'dwg2018')).subarray(0, 6).toString()).toBe('AC1032');
  expect((await save(page, 'dwg', 'plan.dxf', 'dxf2010')).toString()).toContain('절단-콘크리트');
  await page.getByTestId('browser-view-가-가').click();
  await shot(page, 'section');
  await save(page, 'dwg', 'section.dwg', 'dwg2010');
  await page.getByTestId('browser-view-정면도').click();
  await shot(page, 'elevation');
  await save(page, 'dwg', 'elevation.dwg');
});

test('방이 많은 층도 오래 걸리지 않는다', async ({ page }) => {
  test.setTimeout(180_000);
  await app(page, (o) => {
    const q = () => o.store.query();
    const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(command + JSON.stringify(r)); return r.result; };
    const l = q().levels()[0].id;
    const typeId = q().all('type').find((t: any) => t.ifcClass === 'IfcWallType' && t.name.startsWith('외벽')).id;
    const win = q().familyTypes(q().families().find((f: any) => f.name === '고정창').id)[0].id;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      const [x, y] = [i * 5000, j * 5000];
      const [w] = run('wall.create', { levelId: l, typeId, height: 3000, lines: [{ a: [x, y], b: [x + 4000, y] }, { a: [x + 4000, y], b: [x + 4000, y + 4000] }] }).elementIds;
      run('opening.place', { hostId: w, typeId: win, at: [x + 2000, y] });
    }
  });
  await app(page, (o) => o.app.whenDrawn(60_000));
  await page.getByTestId('browser-view-레벨 1').click();
  const t0 = Date.now();
  await save(page, 'dwg', 'many-plan.dwg');
  const t1 = Date.now();
  await page.getByTestId('browser-view-정면도').click();
  await save(page, 'dwg', 'many-elevation.dwg');
  const t2 = Date.now();
  await page.getByTestId('rb-view-3d').click();
  await save(page, 'skp', 'many.skp');
  console.log(`평면도 ${t1 - t0} ms, 입면도 ${t2 - t1} ms, SKP ${Date.now() - t2} ms`);
  expect(t2 - t0).toBeLessThan(60_000);
});
