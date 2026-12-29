import { expect, test, type Page } from '@playwright/test';

// 오른쪽 버튼 메뉴와 돌리는 중심
const g = <T>(page: Page, f: (o: any) => T) => page.evaluate(`(${f.toString()})(window.__openbim)`) as Promise<T>;
const rect = (x: number, y: number, w = 1000) => [[x, y], [x + w, y], [x + w, y + 1000], [x, y + 1000]];
const boxes = (page: Page) =>
  page.evaluate((ps) => {
    const { app, store } = (window as any).__openbim;
    const levelId = store.query().levels()[0].id;
    for (const profile of ps) app.run({ command: 'inPlace.create', args: { levelId, forms: [{ profile, end: 1000 }] } });
    app.openView(store.query().views().find((v: any) => v.viewType === '3d').id);
    app.viewport.fit();
  }, [rect(0, 0), rect(4000, 0), rect(0, 5000)]);
const at = (page: Page, p: number[]) => page.evaluate((p) => { const { app } = (window as any).__openbim; const s = app.viewport.toScreen(...p); const r = app.viewport.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; }, p);
const right = async (page: Page, p: number[]) => { const s = await at(page, p); await page.mouse.click(s.x, s.y, { button: 'right' }); };
const menu = (page: Page) => page.getByTestId('ctx-menu');

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('요소를 우클릭: 그것을 고르고, 맞춤·숨기기·이동. 빈 곳은 전체 보기', async ({ page }) => {
  await boxes(page);
  await page.waitForFunction(() => !(window as any).__openbim.app.modelView.busy);
  await right(page, [500, 500, 1000]);
  await expect(menu(page)).toBeVisible();
  await page.screenshot({ path: 'test-results/context-menu.png' });
  expect(await g(page, (o) => o.app.selection.length)).toBe(1);
  await page.getByTestId('ctx-fit-picked').click();
  await expect(menu(page)).toBeHidden();
  const c = await at(page, [500, 500, 500]);
  const mid = await g(page, (o) => { const r = o.app.viewport.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  expect(Math.hypot(c.x - mid.x, c.y - mid.y)).toBeLessThan(2);
  expect(await g(page, (o) => o.app.viewport.view.halfHeight)).toBeLessThan(1500);
  await right(page, [500, 500, 1000]);
  await page.getByTestId('ctx-hide').click();
  expect(await g(page, (o) => o.app.modelView.boxes().length)).toBe(2);
  // 빈 곳
  await right(page, [-600, -600, 0]);
  await page.getByTestId('ctx-endTemp').click();
  expect(await g(page, (o) => o.app.modelView.boxes().length)).toBe(3);
  await right(page, [-600, -600, 0]);
  await page.getByTestId('ctx-fit').click();
  expect(await g(page, (o) => o.app.viewport.view.halfHeight)).toBeGreaterThan(2500);
  // Esc로 닫고, 이동 도구 중의 우클릭은 전처럼 취소
  await right(page, [500, 500, 1000]);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await right(page, [500, 500, 1000]);
  await page.getByTestId('ctx-op-move').click();
  expect(await g(page, (o) => o.app.op?.op)).toBe('move');
  await right(page, [500, 500, 1000]);
  expect(await g(page, (o) => !!o.app.op)).toBe(false);
  await expect(menu(page)).toBeHidden();
});

test('선택한 것에 단면 상자, 반복, 같은 유형 모두 선택', async ({ page }) => {
  await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    const q = store.query();
    const typeId = q.all('type').find((x: any) => x.name.startsWith('외벽')).id;
    app.run({ command: 'wall.create', args: { levelId: q.levels()[0].id, typeId, lines: [{ a: [0, 0], b: [4000, 0] }, { a: [0, 5000], b: [4000, 5000] }] } });
    app.openView(q.views().find((v: any) => v.viewType === '3d').id);
    app.viewport.fit();
  });
  await page.keyboard.type('wa');
  expect(await g(page, (o) => !!o.app.sketch)).toBe(true);
  // 아무것도 안 그린 채 우클릭 = 스케치 메뉴
  await right(page, [2000, 2500, 0]);
  await expect(page.getByTestId('ctx-cancel')).toBeVisible();
  await page.getByTestId('ctx-cancel').click();
  expect(await g(page, (o) => !!o.app.sketch)).toBe(false);
  await right(page, [2000, -100, 1500]);
  await page.getByTestId('ctx-same-type').click();
  expect(await g(page, (o) => o.app.selection.length)).toBe(2);
  await g(page, (o) => o.app.setSelection([o.store.query().all('element')[0].id]));
  await right(page, [2000, 2500, 0]);
  await page.getByTestId('ctx-box-picked').click();
  expect(await g(page, (o) => { const b = o.app.activeView().sectionBox; return !!b && b.max[1] < 2000; })).toBe(true);
  await right(page, [2000, 1200, 0]);
  await expect(page.getByTestId('ctx-repeat')).toHaveText(/반복: 벽/);
  await page.getByTestId('ctx-repeat').click();
  expect(await g(page, (o) => !!o.app.sketch)).toBe(true);
});

test('인플레이스 편집 중의 메뉴', async ({ page }) => {
  await page.getByTestId('rb-inPlace').click();
  await page.evaluate(() => { const { app } = (window as any).__openbim; app.inPlace.addForms([{ profile: { outer: [[0, 0], [2000, 0], [2000, 1000], [0, 1000]] }, start: 0, end: 1000 }]); app.inPlace.select(null); app.refresh(); app.viewport.fit(); });
  await right(page, [300, 300, 1000]);
  await expect(page.getByTestId('ctx-ip-editForm')).toBeVisible();
  expect(await g(page, (o) => !!o.app.inPlace.selected)).toBe(true);
  await page.getByTestId('ctx-ip-delete').click();
  expect(await g(page, (o) => o.app.inPlace.forms.length)).toBe(0);
});

test('Shift+휠 드래그: 요소들의 중심의 평균이 화면에 머문다. 고른 것이 있으면 그 중심', async ({ page }) => {
  await boxes(page);
  await page.waitForFunction(() => !(window as any).__openbim.app.modelView.busy);
  // 화면을 옆으로 밀어 두어 가운데와 물체의 중심이 다르게
  await g(page, (o) => { o.app.viewport.view.target.x += 3000; o.app.viewport.updateCamera(); });
  const turn = async () => {
    const b = (await page.locator('canvas').first().boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.keyboard.down('Shift');
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(x + 90, y + 40, { steps: 5 });
    await page.mouse.up({ button: 'middle' });
    await page.keyboard.up('Shift');
  };
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const mean = [(500 + 4500 + 500) / 3, (500 + 500 + 5500) / 3, 500];
  const before = await at(page, mean);
  const theta = await g(page, (o) => o.app.viewport.view.theta);
  await turn();
  expect(Math.abs((await g(page, (o) => o.app.viewport.view.theta)) - theta)).toBeGreaterThan(0.5);
  expect(near(await at(page, mean), before)).toBeLessThan(0.5);
  await page.waitForTimeout(400);
  await g(page, (o) => o.app.setSelection([o.store.query().all('element')[1].id]));
  const c = await g(page, (o) => o.app.modelView.boxes(o.app.selection)[0].getCenter(o.app.viewport.view.target.clone()).toArray());
  const one = await at(page, c);
  await turn();
  expect(near(await at(page, c), one)).toBeLessThan(0.5);
});
