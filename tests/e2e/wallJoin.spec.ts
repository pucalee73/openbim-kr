import { expect, test, type Page } from '@playwright/test';

// 벽 접합: 그리면 맞물리고, 이음선이 없고, 끝마다 끌 수 있다

const at = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => {
    const { viewport: v } = (window as any).__openbim;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, 0);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y] as const);
const click = async (page: Page, x: number, y: number, button: 'left' | 'right' = 'left') => {
  const q = await at(page, x, y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y, { button });
};
/** 화면 절단선: 굵기(px) → 총 길이(mm) */
const cuts = (page: Page) =>
  page.evaluate(() => Object.fromEntries((window as any).__openbim.app.sectionBox.outline.children.map((l: any) => {
    const a = l.geometry.attributes.instanceStart.data.array;
    let L = 0;
    for (let i = 0; i < a.length; i += 6) L += Math.hypot(a[i + 3] - a[i], a[i + 4] - a[i + 1], a[i + 5] - a[i + 2]);
    return [Math.round(l.material.linewidth * 100) / 100, Math.round(L)];
  })) as Record<string, number>);
const joins = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('relation').filter((r: any) => r.relType === 'joins').length);

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate(() => {
    const { viewport: v } = (window as any).__openbim;
    v.view.target.set(3000, 2000, 0);
    v.view.halfHeight = 3500;
    v.updateCamera();
  });
  await page.getByTestId('rb-wall').click();
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('사각형으로 그리면 네 모서리가 이어지고 콘크리트 사이에 선이 없다', async ({ page }) => {
  await page.getByTestId('rb-tool-rect').click();
  await click(page, 0, 0);
  await click(page, 6000, 4000);
  expect(await joins(page)).toBe(4);
  // 콘크리트 외곽 = 바깥 둘레 + 안쪽 둘레뿐 (모서리의 비스듬한 이음선 없음)
  const c = await cuts(page);
  expect(c['2.5']).toBe(2 * (6200 + 4200) + 2 * (5800 + 3800));
  expect(c['1.5']).toBe(2 * (6640 + 4640) + 2 * (6460 + 4460));
  await page.keyboard.press('Escape');
  // 내벽을 T자로: 콘크리트가 외벽 콘크리트와 이어진다
  await page.getByTestId('rb-wall').click();
  await page.getByTestId('prop-wall-type').selectOption({ label: '내벽 - 콘크리트 200' });
  await click(page, 3000, 0);
  await click(page, 3000, 4000);
  await click(page, 3000, 4000, 'right');
  expect(await joins(page)).toBe(6);
  expect((await cuts(page))['2.5']).toBe(2 * (6200 + 4200) + 2 * (5800 + 3800) + 2 * 3800 - 2 * 200);
  // 단면도에서도 이음 자리에 선이 없다 (외벽 콘크리트 한 칸 = 둘레)
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  expect(await joins(page)).toBe(4);
});

test('끝 점 우클릭으로 접합을 끄고 켠다. 속성창에서도', async ({ page }) => {
  await click(page, 0, 0);
  await click(page, 0, 4000);
  await click(page, 5000, 4000);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect(await joins(page)).toBe(1);
  await click(page, 3000, 4000);
  await page.getByTestId('wall-grip-a').click({ button: 'right' });
  expect(await joins(page)).toBe(0);
  await expect(page.getByTestId('wall-grip-a')).toHaveClass(/off/);
  await expect(page.getByTestId('opt-join-start')).not.toBeChecked();
  await page.getByTestId('opt-join-start').check();
  expect(await joins(page)).toBe(1);
  // 끝을 끌어 떼면 끊어진다
  const g = await page.getByTestId('wall-grip-a').boundingBox();
  const to = await at(page, 1500, 4000);
  await page.mouse.move(g!.x + 6, g!.y + 6);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  expect(await joins(page)).toBe(0);
});

test('높이가 다른 벽과 만나도 이어진 면에는 가로선이 없다 (3D, 단면도)', async ({ page }) => {
  await page.keyboard.press('Escape');
  const id = await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    const q = store.query();
    const ty = (n: string) => q.all('type').find((x: any) => x.name.startsWith(n)).id;
    const wall = (t: string, a: number[], b: number[], height: number) => app.run({ command: 'wall.create', args: { levelId: q.levels()[0].id, typeId: ty(t), lines: [{ a, b }], height } }).result.elementIds[0];
    const ext = wall('외벽', [0, 4000], [6000, 4000], 3000);
    wall('내벽', [3000, 0], [3000, 4000], 2400);
    return ext;
  });
  // 외벽의 2400 높이 가로선: 내벽 자리(내벽 마감 바깥 폭 300)만 남는다
  const at2400 = await page.evaluate((id) => {
    const p = (window as any).__openbim.app.modelView.segments(id);
    const long: number[] = [];
    for (let i = 0; i < p.length; i += 6) if (Math.abs(p[i + 2] - 2400) < 0.01 && Math.abs(p[i + 5] - 2400) < 0.01) long.push(Math.hypot(p[i + 3] - p[i], p[i + 4] - p[i + 1]));
    return Math.max(0, ...long);
  }, id);
  expect(at2400).toBeLessThanOrEqual(300.01);
  // 내벽이 없는 자리의 단면: 층마다 둘레만
  await page.evaluate(() => { const { app } = (window as any).__openbim; const r = app.run({ command: 'view.create', args: { viewType: 'section', line: [[1000, 3000], [1000, 5000]], depth: 500 } }); app.openView(r.result.viewId); });
  const c = await cuts(page);
  expect(c['2.5']).toBe(2 * 3200);
  expect(c['1']).toBe(2 * 3100 + 2 * 2 * 3009.5);
});

test('벽을 옮기면 붙은 벽이 따라온다 (미리보기까지). 분리를 켜면 그 벽만', async ({ page }) => {
  await page.getByTestId('rb-tool-rect').click();
  await click(page, 0, 0);
  await click(page, 6000, 3000);
  await page.keyboard.press('Escape');
  const bounds = () => page.evaluate(() => { const b = (window as any).__openbim.app.modelView.bounds(); return [b.min.y, b.max.y].map(Math.round); });
  await click(page, 3000, 3000);
  await page.keyboard.press('m');
  await page.keyboard.press('v');
  await expect(page.getByTestId('opt-detach')).not.toBeChecked();
  await click(page, 3000, 3000);
  const q = await at(page, 3000, 4000);
  await page.mouse.move(q.x, q.y);
  // 끄는 동안 옮기는 벽과 따라오는 두 벽을 숨기고 새 모양을 보여 준다
  expect(await page.evaluate(() => (window as any).__openbim.app.modelView.visibleMeshes().length)).toBe(1);
  expect(await page.evaluate(() => (window as any).__openbim.app.modelView.ghostGroup.children.length)).toBe(3 * 7);
  await page.keyboard.type('1000');
  await page.keyboard.press('Enter');
  expect(await bounds()).toEqual([-320, 4320]);
  expect(await joins(page)).toBe(4);
  expect(await page.evaluate(() => (window as any).__openbim.app.modelView.visibleMeshes().length)).toBe(4);
  await page.keyboard.press('Control+z');
  expect(await bounds()).toEqual([-320, 3320]);
  // 분리
  await page.keyboard.press('m');
  await page.keyboard.press('v');
  await page.getByTestId('opt-detach').check();
  await click(page, 3000, 3000);
  await page.mouse.move(q.x, q.y);
  await page.keyboard.type('1000');
  await page.keyboard.press('Enter');
  expect(await joins(page)).toBe(2);
});
