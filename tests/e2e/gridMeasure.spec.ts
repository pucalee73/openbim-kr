import { expect, test, type Page } from '@playwright/test';

// 줄자, 작업 기준면의 그리드 (켜고 끄기, 간격, 진하기, 경사면) — 결정사항 2026-12-29 (15)
const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const { viewport: v } = (window as any).__openbim;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number, z = 0, dx = 0, button: 'left' | 'right' = 'left') => {
  const q = await at(page, x, y, z);
  await page.mouse.move(q.x + dx + 1, q.y);
  await page.mouse.move(q.x + dx, q.y);
  await page.mouse.click(q.x + dx, q.y, { button });
};
const wall = (page: Page) =>
  page.evaluate(() => {
    const { store, app } = (window as any).__openbim;
    const q = store.query();
    const typeId = q.all('type').find((x: any) => x.name.startsWith('칸막이')).id;
    app.run({ command: 'wall.create', args: { typeId, levelId: q.levels()[0].id, lines: [{ a: [0, 0], b: [6000, 0] }], height: 3000 } });
  });
const grid = (page: Page) => page.evaluate(() => (window as any).__openbim.viewport.gridState);
const look = (page: Page, name: string, half: number, target: number[]) =>
  page.evaluate(([name, half, target]) => {
    const { app, viewport: v } = (window as any).__openbim;
    app.openView(app.store.query().views().find((x: any) => x.name === name).id);
    v.stopAnimation();
    v.view.target.set(...target);
    v.view.halfHeight = half;
    v.updateCamera();
  }, [name, half, target] as const);

test.beforeEach(async ({ page }) => {
  (page as any).__errors = [];
  page.on('pageerror', (e) => (page as any).__errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && (page as any).__errors.push(m.text()));
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('줄자: 평면도에서 끝점끼리, 이어 재기, 끝내기와 끄기', async ({ page }) => {
  await wall(page);
  await look(page, '레벨 1', 4000, [3000, 0, 0]);
  await page.getByTestId('view-measure').click();
  await expect(page.getByTestId('status-hint')).toContainText('첫 점');
  const y = await page.evaluate(() => Math.max(...(window as any).__openbim.app.modelEdges().flatMap((e: any) => e.pts.map((p: any) => p[1]))));
  await click(page, 0, y, 0, 4); // 4픽셀 비켜 눌러도 끝점에 붙는다
  await click(page, 6000, y, 0, -4);
  await expect(page.getByTestId('measure-length')).toContainText('6000');
  await expect(page.getByTestId('measure-Z')).toContainText('0');
  await click(page, 6000, y + 1500);
  await expect(page.getByTestId('measure-total')).toBeVisible();
  // 우클릭: 이번 것을 끝냄. 숫자는 남는다. Esc: 끔
  await page.mouse.click(700, 300, { button: 'right' });
  await expect(page.getByTestId('context-menu')).toHaveCount(0);
  await expect(page.getByTestId('measure-box')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('measure-box')).toBeHidden();
  // 모델과 선택은 그대로
  expect(await page.evaluate(() => (window as any).__openbim.app.selection.length)).toBe(0);
});

test('줄자: 3D에서 높이, 스케치를 하던 중에도', async ({ page }) => {
  await wall(page);
  await look(page, '3D 뷰', 4000, [3000, 0, 1500]);
  await page.keyboard.type('me');
  const y = await page.evaluate(() => { const c = (window as any).__openbim.app.modelEdges().flatMap((e: any) => e.pts.map((p: any) => p[1])); return Math.min(...c); });
  await click(page, 6000, y, 0);
  await click(page, 6000, y, 3000);
  await expect(page.getByTestId('measure-length')).toContainText('3000');
  if (process.env.SHOT) await page.screenshot({ path: '/home/claude/out/measure.png' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await look(page, '레벨 1', 4000, [3000, 0, 0]);
  await page.getByTestId('rb-wall').click();
  await click(page, 0, -2000);
  await page.keyboard.type('me');
  await click(page, 0, 2500);
  await click(page, 2000, 2500);
  await expect(page.getByTestId('measure-length')).toContainText('2000');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await click(page, 3000, -2000);
  await page.getByTestId('rb-finish').click();
  expect(await page.evaluate(() => (window as any).__openbim.store.query().all('element').length)).toBe(2);
});

test('그리드: 켜고 끄기, 간격, 진하기를 기억한다. 도면 뷰는 따로', async ({ page }) => {
  await wall(page);
  await look(page, '3D 뷰', 4000, [3000, 0, 1500]);
  expect((await grid(page)).visible).toBe(true);
  await page.getByTestId('view-grid-more').click();
  await page.getByTestId('grid-spacing').fill('1200/2');
  await page.getByTestId('grid-spacing').press('Enter');
  await expect(page.getByTestId('grid-spacing')).toHaveValue('600');
  await page.getByTestId('grid-ink').fill('8');
  if (process.env.SHOT) await page.screenshot({ path: '/home/claude/out/grid-settings.png' });
  await page.getByTestId('view-grid').click();
  expect((await grid(page)).visible).toBe(false);
  await expect(page.getByTestId('grid-pop')).toBeHidden();
  await look(page, '레벨 1', 4000, [3000, 0, 0]);
  expect((await grid(page)).visible).toBe(false);
  await page.getByTestId('view-grid').click();
  expect((await grid(page)).visible).toBe(true);
  if (process.env.SHOT) await page.screenshot({ path: '/home/claude/out/grid-plan.png' });
  await page.reload();
  await look(page, '3D 뷰', 4000, [3000, 0, 1500]);
  expect((await grid(page)).visible).toBe(false);
  await page.getByTestId('view-grid-more').click();
  await expect(page.getByTestId('grid-spacing')).toHaveValue('600');
  await expect(page.getByTestId('grid-ink')).toHaveValue('8');
});

test('경사면을 작업면으로 정하면 그리드가 그 면에 놓이고, 끝내면 레벨로 돌아온다', async ({ page }) => {
  // 박공지붕 모양의 인플레이스
  await page.evaluate(() => {
    const { store, app } = (window as any).__openbim;
    const levelId = store.query().levels()[0].id;
    const r = app.run({ command: 'inPlace.create', args: { levelId, forms: [{ kind: 'extrude', plane: { line: [[0, 0], [6000, 0]] }, profile: [[0, 0], [6000, 0], [6000, 1000], [3000, 3000], [0, 1000]], start: 0, end: 5000 }] } });
    if (!r.ok) throw new Error(JSON.stringify(r));
  });
  await page.evaluate(() => (window as any).__openbim.app.whenDrawn(8000));
  const b = await page.evaluate(() => { const b = (window as any).__openbim.app.modelView.bounds(); return [b.min.toArray(), b.max.toArray()]; });
  const y = (b[0]![1]! + b[1]![1]!) / 2;
  await look(page, '3D 뷰', 5000, [3000, y, 1500]);
  await page.getByTestId('rb-inPlace').click();
  await page.getByTestId('rb-ip-plane').click();
  await page.waitForTimeout(200);
  await click(page, 4500, y, 2000);
  const slope = 3 / Math.hypot(2, 3);
  await expect.poll(async () => (await grid(page)).frame.w[2]).toBeCloseTo(slope, 3); // 정하자마자
  await page.getByTestId('rb-ip-solid').click();
  await page.waitForTimeout(900);
  const g = await grid(page);
  expect(g.frame.w[2]).toBeCloseTo(slope, 3);
  if (process.env.SHOT) await page.screenshot({ path: '/home/claude/out/grid-slope-front.png' });
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.theta = -0.9; v.view.phi = 0.5; v.view.halfHeight = 5000; v.updateCamera(); });
  if (process.env.SHOT) await page.screenshot({ path: '/home/claude/out/grid-slope.png' });
  await page.getByTestId('rb-cancel').click();
  await page.getByTestId('rb-ip-cancel').click();
  expect((await grid(page)).frame.w).toEqual([0, 0, 1]);
});
