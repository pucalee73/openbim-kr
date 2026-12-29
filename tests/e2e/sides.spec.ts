import { expect, test, type Page } from '@playwright/test';

// 옆면 막기 (결정사항 2026-12-30): 개구부의 옆면은 벽의 내부마감으로, 벽 없는 바닥의 옆면은 석고보드 50으로
const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const { viewport: v } = (window as any).__openbim;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number, z = 0) => {
  const q = await at(page, x, y, z);
  await page.mouse.move(q.x + 1, q.y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y);
};
const look = (page: Page, name: string, half: number, target: number[], theta?: number, phi?: number) =>
  page.evaluate(([name, half, target, theta, phi]) => {
    const { app, viewport: v } = (window as any).__openbim;
    app.openView(app.store.query().views().find((x: any) => x.name === name).id);
    v.stopAnimation();
    v.view.target.set(...(target as number[]));
    v.view.halfHeight = half;
    if (theta !== undefined) (v.view.theta = theta), (v.view.phi = phi);
    v.updateCamera();
  }, [name, half, target, theta, phi] as const);
const run = (page: Page, command: string, args: object): Promise<any> =>
  page.evaluate(([command, args]) => {
    const r = (window as any).__openbim.app.run({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  }, [command, args] as const);
const ids = (page: Page) =>
  page.evaluate(() => {
    const q = (window as any).__openbim.store.query();
    const of = (n: string) => q.all('type').find((t: any) => t.name.startsWith(n)).id;
    return { levelId: q.levels()[0].id, house: of('주택'), outer: of('외벽'), gypsum: q.all('material').find((m: any) => m.name === '석고보드').id };
  });
const last = (page: Page, kind: string): Promise<any> => page.evaluate((kind) => (window as any).__openbim.store.query().all('element').filter((e: any) => e.recipe.kind === kind).at(-1), kind);

test.beforeEach(async ({ page }) => {
  (page as any).__errors = [];
  page.on('pageerror', (e) => (page as any).__errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && (page as any).__errors.push(m.text()));
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('개구부: 옆면 막기가 켜진 채로 놓이고, 끄고 켤 수 있다', async ({ page }) => {
  const t = await ids(page);
  const w = (await run(page, 'wall.create', { typeId: t.outer, levelId: t.levelId, lines: [{ a: [0, 0], b: [6000, 0] }], height: 3000 })).elementIds[0];
  await look(page, '레벨 1', 4000, [3000, 0, 0]);
  await rb(page, 'opening');
  await expect(page.getByTestId('prop-lining')).toBeChecked();
  await click(page, 3000, 0);
  await page.keyboard.press('Escape');
  const o = await last(page, 'family');
  expect(o.recipe.lining).toBe(true);
  await page.evaluate((id) => (window as any).__openbim.app.select(id), o.id);
  await expect(page.getByTestId('prop-lining-material')).toContainText('석고보드 9.5 mm');
  if (process.env.SHOT) {
    await page.evaluate(() => (window as any).__openbim.app.select(null));
    await look(page, '3D 뷰', 1700, [3000, 0, 1200], -1.0, 0.3);
    await page.waitForTimeout(800);
    await page.screenshot({ path: '/home/claude/out/opening-lining.png' });
    await page.evaluate((id) => (window as any).__openbim.app.select(id), o.id);
  }
  await page.getByTestId('prop-lining').click();
  expect((await last(page, 'family')).recipe.lining).toBeUndefined();
  // 문·창에는 없다
  await rb(page, 'door');
  await expect(page.getByTestId('prop-lining')).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(w).toBeTruthy();
});

test('바닥: 그리면 옆면이 막히고, 벽을 붙이면 그 자리만 없어진다', async ({ page }) => {
  const t = await ids(page);
  await look(page, '레벨 1', 4000, [3000, 2000, 0]);
  await rb(page, 'floor');
  await rb(page, 'tool-rect');
  await click(page, 0, 0);
  await click(page, 6000, 4000);
  await rb(page, 'finish');
  const f = await last(page, 'floor');
  expect(f.params.closeSides).toBe(true);
  const solids = () => page.evaluate((id) => { const p = (window as any).__openbim.app.modelView.boundsOf(id); return [p.min.x, p.max.x, p.min.y, p.max.y].map(Math.round); }, f.id);
  expect(await solids()).toEqual([0, 6000, 0, 4000]); // 경계선 안쪽에 선다
  await page.evaluate((id) => (window as any).__openbim.app.select(id), f.id);
  await expect(page.getByTestId('prop-closeSides')).toBeChecked();
  const volume = async () => page.getByTestId('props').innerText();
  const before = await volume();
  if (process.env.SHOT) {
    await page.evaluate(() => (window as any).__openbim.app.select(null));
    await look(page, '3D 뷰', 2600, [3000, 1500, 0], -0.9, 0.35);
    await page.waitForTimeout(600);
    await page.screenshot({ path: '/home/claude/out/floor-sides.png' });
  }
  await run(page, 'wall.create', { typeId: t.outer, levelId: t.levelId, lines: [{ a: [100, 0], b: [100, 4000] }], height: 1200 });
  if (process.env.SHOT) {
    await page.waitForTimeout(600);
    await page.screenshot({ path: '/home/claude/out/floor-sides-wall.png' });
  }
  await page.evaluate((id) => (window as any).__openbim.app.select(id), f.id);
  expect(await volume()).not.toBe(before);
  // 옆면을 벽으로 분리: 벽 셋이 골라지고, 되돌리면 한 번에 돌아온다
  await page.getByTestId('floor-detach-sides').click();
  await expect(page.getByTestId('toast')).toContainText('벽 3개로');
  expect(await page.evaluate(() => (window as any).__openbim.app.selection.length)).toBe(3);
  if (process.env.SHOT) {
    await page.waitForTimeout(600);
    await page.screenshot({ path: '/home/claude/out/floor-sides-detached.png' });
  }
  await page.evaluate((id) => (window as any).__openbim.app.select(id), f.id);
  await expect(page.getByTestId('floor-detach-sides')).toHaveCount(0);
  await expect(page.getByTestId('prop-face')).toBeChecked();
  await rb(page, 'undo');
  await page.evaluate((id) => (window as any).__openbim.app.select(id), f.id);
  await page.getByTestId('prop-closeSides').click();
  expect((await last(page, 'floor')).params.closeSides).toBe(false);
});
