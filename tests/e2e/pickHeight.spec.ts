import { expect, test, type Page } from '@playwright/test';

// 선 선택의 옵션: 선택한 선의 높이로 작업면 옮기기

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const at = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const hover = async (page: Page, x: number, y: number, z: number) => {
  const p = await at(page, x, y, z);
  await page.mouse.move(p.x - 2, p.y);
  await page.mouse.move(p.x, p.y);
  return p;
};
const click = async (page: Page, x: number, y: number, z: number) => {
  const p = await hover(page, x, y, z);
  await page.mouse.click(p.x, p.y);
};
const volume = (page: Page, v: number) => expect(page.getByTestId('prop-ip-volume')).toHaveText(new RegExp(`${v.toFixed(4)} m³`), { timeout: 60_000 });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  // D자 판 (직선 + 접하는 반원), 0~300
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[0, 0], [2000, 0], [2000, 2000], [0, 2000]], arcs: [{ edge: 1, mid: [3000, 1000] }], height: 300 } });
    o.app.select(null);
    o.viewport.fit();
  });
  await rb(page, 'inPlace');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

const sketch = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__openbim.app.sketch;
    return { z: s.z, start: s.baseOffset, height: s.height, lines: s.session.state.opens.length + s.session.state.loops.length };
  });
const toast = (page: Page) => page.getByTestId('toast');
const opt = (page: Page) => page.getByTestId('opt-pick-height');

test('익스트루전: 끄면 지금 작업면, 켜면 첫 선의 높이가 시작. 실행 취소하면 높이도 돌아옴', async ({ page }) => {
  await rb(page, 'ip-solid');
  await rb(page, 'tool-rect');
  await expect(opt(page)).toHaveCount(0); // 선 선택일 때만
  await rb(page, 'tool-pick');
  await expect(opt(page)).not.toBeChecked();
  const h0 = (await sketch(page)).height;
  await click(page, 1000, 0, 300);
  expect(await sketch(page)).toEqual({ z: 0, start: 0, height: h0, lines: 1 });
  await page.keyboard.press('Control+z');
  await opt(page).check();
  await hover(page, 1000, 0, 300);
  await expect(page.getByText('Z = 300', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/pick-height.png' });
  await click(page, 1000, 0, 300);
  await expect(toast(page)).toContainText('작업면을 Z = 300');
  expect(await sketch(page)).toEqual({ z: 300, start: 300, height: h0, lines: 1 });
  await expect(page.getByTestId('prop-sk-start')).toHaveValue('300.00');
  await expect(page.getByTestId('prop-workplane')).toContainText('Z = 300');
  await page.keyboard.press('Control+z');
  expect(await sketch(page)).toEqual({ z: 0, start: 0, height: h0, lines: 0 });
  await page.keyboard.press('Control+y');
  expect(await sketch(page)).toEqual({ z: 300, start: 300, height: h0, lines: 1 });
  // 둘째 선은 높이가 달라도 지금 작업면에
  await click(page, 0, 1000, 0);
  await expect(toast(page)).toContainText('지금 작업면(Z = 300)');
  expect((await sketch(page)).z).toBe(300);
  await click(page, 1000, 2000, 300);
  await click(page, 3000, 1000, 300);
  expect(await sketch(page)).toEqual({ z: 300, start: 300, height: h0, lines: 1 });
  // 시작을 고치면 작업면도 따라간다
  await page.getByTestId('prop-sk-start').fill('400');
  await page.getByTestId('prop-sk-start').press('Enter');
  expect((await sketch(page)).z).toBe(400);
  await page.getByTestId('prop-sk-end').fill('600');
  await page.getByTestId('prop-sk-end').press('Enter');
  await rb(page, 'finish');
  await volume(page, (4 + Math.PI / 2) * 0.2);
  expect(await page.evaluate(() => (({ start, end }) => ({ start, end }))((window as any).__openbim.app.inPlace.forms[0]))).toEqual({ start: 400, end: 600 });
  // 기존 형상의 스케치 편집에는 없음
  await rb(page, 'ip-editForm');
  await rb(page, 'tool-pick');
  await expect(opt(page)).toHaveCount(0);
});

test('스윕 경로와 회전: 작업면 높이가 바뀌고, 켠 상태가 이어지며, 축은 따라감', async ({ page }) => {
  await rb(page, 'ip-sweep');
  await rb(page, 'tool-pick');
  await page.locator('.prow', { has: opt(page) }).locator('label').click(); // 글자를 눌러도 켜짐
  await expect(opt(page)).toBeChecked();
  await click(page, 1000, 0, 300);
  await expect(page.getByTestId('prop-sk-planeZ')).toHaveValue('300.00');
  await rb(page, 'finish');
  await expect.poll(() => page.evaluate(() => !(window as any).__openbim.viewport.anim)).toBe(true);
  await rb(page, 'tool-rect');
  await type(page, '0,0', '100,100');
  await rb(page, 'finish');
  await volume(page, 2 * 0.01);
  expect(await page.evaluate(() => (window as any).__openbim.app.inPlace.forms[0].plane)).toEqual({ z: 300 });
  await expect.poll(() => page.evaluate(() => !(window as any).__openbim.viewport.anim)).toBe(true);
  // 회전 (레벨 면): 축을 먼저 그리고 단면 선을 고른다
  await rb(page, 'ip-revolve');
  await page.keyboard.press('Enter');
  await type(page, '-500,0', '-500,1000');
  await rb(page, 'tool-pick');
  await expect(opt(page)).toBeChecked();
  await click(page, 0, 1500, 300);
  await expect(page.getByTestId('prop-sk-planeZ')).toHaveValue('300.00');
  expect((await sketch(page)).z).toBe(300);
});

test('평면도: 위아래 모서리가 겹치면 절단면 아래에서 보이는 높이', async ({ page }) => {
  await page.getByTestId('rb-ip-cancel').click();
  await page.getByTestId('browser-view-레벨 1').dblclick();
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-pick');
  await opt(page).check();
  await click(page, 1000, 0, 300);
  expect((await sketch(page)).z).toBe(300);
  await page.keyboard.press('Control+z');
  // 절단면(1200)보다 높은 요소는 바닥 높이로
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[0, -2000], [2000, -2000], [2000, -1000], [0, -1000]], height: 3000, baseOffset: 100 } });
    o.viewport.fit();
  });
  await click(page, 1000, -2000, 100);
  expect((await sketch(page)).z).toBe(100);
});
