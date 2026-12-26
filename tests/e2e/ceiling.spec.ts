import { expect, test, type Page } from '@playwright/test';

// 천장: 방을 클릭해 만들기, 천장고와 플레넘, 경계 그리기, 유형 편집. 벽의 공기 레이어 (결정사항 2026-12-26 (11))

const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const { viewport: v } = (window as any).__openbim;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number) => {
  const q = await at(page, x, y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y);
};
const key = async (page: Page, s: string) => {
  for (const k of s) await page.keyboard.press(k);
};
const ceilings = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').filter((e: any) => e.recipe.kind === 'ceiling'));
const xs = (c: any) => [Math.min(...c.recipe.profile.outer.map((p: number[]) => p[0])), Math.max(...c.recipe.profile.outer.map((p: number[]) => p[0]))].map(Math.round);

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await page.evaluate(() => {
    const { store, executor } = (window as any).__openbim;
    const go = (command: string, args: object) => {
      const r = executor.execute({ command, args });
      if (!r.ok) throw new Error(JSON.stringify(r));
      return r.result;
    };
    go('level.create', { elevation: 3300, name: '레벨 2' });
    const [l1, l2] = store.query().levels().map((l: any) => l.id);
    const type = (c: string, n: string) => store.query().all('type').find((x: any) => x.ifcClass === c && x.name.includes(n)).id;
    go('wall.create', { levelId: l1, typeId: type('IfcWallType', '외벽'), topLevelId: l2, lines: [{ a: [0, 0], b: [0, 4000] }, { a: [0, 4000], b: [6000, 4000] }, { a: [6000, 4000], b: [6000, 0] }, { a: [6000, 0], b: [0, 0] }] });
    go('wall.create', { levelId: l1, typeId: type('IfcWallType', '칸막이'), topLevelId: l2, lines: [{ a: [3500, 0], b: [3500, 4000] }] });
    go('floor.create', { levelId: l2, typeId: type('IfcSlabType', '주택'), profiles: [{ profile: [[-100, -100], [6100, -100], [6100, 4100], [-100, 4100]] }] });
  });
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate(() => {
    const { viewport: v } = (window as any).__openbim;
    v.view.target.set(3000, 2000, 0);
    v.view.halfHeight = 3500;
    v.updateCamera();
  });
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('방을 클릭할 때마다 천장이 생기고, 열린 자리와 같은 자리는 알려 준다', async ({ page }) => {
  await key(page, 'cl');
  await page.getByTestId('prop-ceiling-height').fill('2500');
  await page.getByTestId('prop-ceiling-height').press('Enter');
  await click(page, 1500, 2000);
  await expect.poll(async () => (await ceilings(page)).length).toBe(1);
  await expect(page.getByTestId('toast')).toContainText('3D');
  await click(page, 1500, 2500);
  await expect(page.getByTestId('toast')).toContainText('이미');
  await click(page, 5000, 2000);
  await expect.poll(async () => (await ceilings(page)).length).toBe(2);
  await click(page, 1500, 5000);
  await expect(page.getByTestId('toast')).toContainText('둘러싸인');
  await page.keyboard.press('Escape');
  const all = await ceilings(page);
  expect(all.map(xs)).toEqual([[150, 3448], [3552, 5850]].map((x) => x.map((v) => expect.closeTo(v, -0.5))));
  expect(all[0].params.baseOffset).toBe(2500);
});

test('속성창: 천장고를 바꾸면 플레넘이, 플레넘을 넣으면 천장고가 바뀐다. 슬라브를 뚫으면 경고', async ({ page }) => {
  await key(page, 'cl');
  await click(page, 1500, 2000);
  await page.keyboard.press('Escape');
  const id = (await ceilings(page))[0].id;
  await page.evaluate((id) => (window as any).__openbim.app.select(id), id);

  const plenum = page.locator('input[data-testid="prop-ceiling-plenum"]');
  await expect(plenum).toHaveValue('580.00');
  await plenum.fill('300');
  await plenum.press('Enter');
  await expect(page.getByTestId('prop-baseOffset')).toHaveValue('2680.00');
  await page.getByTestId('prop-baseOffset').fill('3100');
  await page.getByTestId('prop-baseOffset').press('Enter');
  await expect(page.getByTestId('ceiling-warn')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('ceiling-warn')).toHaveCount(0);
});

test('경계를 직접 그려 일부만 덮으면 끝나는 가장자리에 막음판이 선다. 다시 편집', async ({ page }) => {
  await page.getByTestId('rb-ceiling').click();
  await page.getByTestId('ceiling-draw').click();
  await page.getByTestId('rb-tool-rect').click();
  await click(page, 150, 150);
  await click(page, 1700, 3850);
  await page.getByTestId('rb-finish').click();
  await expect.poll(async () => (await ceilings(page)).length).toBe(1);
  const c = (await ceilings(page))[0];
  const tall = () => page.evaluate((id) => {
    const { app } = (window as any).__openbim;
    return app.modelView.shapesOf(id).filter((s: any) => s.height > 100).length;
  }, c.id);
  expect(await tall()).toBe(1);
  await page.getByTestId('prop-closeEdges').click();
  await expect.poll(tall).toBe(0);
  await page.getByTestId('ceiling-edit-sketch').click();
  await expect(page.getByTestId('prop-sk-base')).toHaveValue('2400.00');
  await page.getByTestId('rb-cancel').click();
});

test('유형 편집: 플레넘은 두께 칸이 없고, 각상 자리를 공기로 채울 수 있다', async ({ page }) => {
  await key(page, 'cl');
  await click(page, 1500, 2000);
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    app.select(store.query().all('element').find((e: any) => e.recipe.kind === 'ceiling').id);
  });
  await page.getByTestId('ceiling-edit-type').click();
  await expect(page.getByTestId('wt-plenum')).toContainText('슬라브까지');
  await expect(page.getByTestId('wt-info')).toContainText('50');
  await page.getByTestId('wt-fill-1').selectOption('air');
  await page.getByTestId('wt-ok').click();
  const layers = await page.evaluate(() => (window as any).__openbim.store.query().all('type').find((x: any) => x.ifcClass === 'IfcCoveringType' && x.name.includes('각상')).layers.map((l: any) => [!!l.air, !!l.gap]));
  expect(layers).toEqual([[false, true], [true, false], [false, false], [false, false]]);
});
