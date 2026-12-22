import { expect, test, type Page } from '@playwright/test';

// 난간: 3D 경로를 그리고(스냅·축 방향·숫자), 표에서 높이를 고치고, 모서리에서 가져와 스윕

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const tab = (page: Page) => page.getByTestId('tab-context');
const toast = (page: Page) => page.getByTestId('toast');
const points = (page: Page) => page.evaluate(() => (window as any).__openbim.app.op.points);
const form = (page: Page) => page.evaluate(() => (window as any).__openbim.app.inPlace.forms.at(-1));
const at = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number, z: number, dx = 0) => {
  const p = await at(page, x, y, z);
  await page.mouse.move(p.x + dx - 2, p.y);
  await page.mouse.move(p.x + dx, p.y);
  await page.mouse.click(p.x + dx, p.y);
};
const settled = (page: Page) => expect.poll(() => page.evaluate(() => !(window as any).__openbim.viewport.anim)).toBe(true);
const rail = async (page: Page) => {
  await rb(page, 'tool-rect');
  await type(page, '-30,-20', '60,40');
  await rb(page, 'finish');
};
const volume = (page: Page, v: number) => expect(page.getByTestId('prop-ip-volume')).toHaveText(new RegExp(`${v.toFixed(4)} m³`), { timeout: 60_000 });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await rb(page, 'inPlace');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('숫자로 계단 난간 그리기 → 표에서 높이 고치기 → 단면 → 경로 다시 편집', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'ip-sweep');
  await rb(page, 'sk-path3d');
  await type(page, '0,0,900', '@300,0', '@2700,0,1800', '@300,0', '@0,1200', '@-300,0', '@-2700,0,1700');
  expect((await points(page)).at(-1)).toEqual([300, 1200, 4400]);
  await page.keyboard.press('Control+z');
  expect(await points(page)).toHaveLength(6);
  await page.keyboard.press('Control+y');
  // 표에서 마지막 점 높이를 4500으로, Tab은 다음 칸으로
  await page.getByTestId('prop-p3-6-y').fill('1200');
  await page.getByTestId('prop-p3-6-y').press('Tab');
  await expect(page.getByTestId('prop-p3-6-z')).toBeFocused();
  await page.keyboard.type('4500');
  await page.keyboard.press('Enter');
  expect((await points(page)).at(-1)).toEqual([300, 1200, 4500]);
  await page.evaluate(() => (window as any).__openbim.viewport.fit());
  await page.screenshot({ path: 'test-results/path3d.png' });
  await page.getByTestId('op-path3d-done').click();
  await expect(tab(page)).toHaveText('수정 | 솔리드 스윕 — 단면 스케치');
  await settled(page);
  await rail(page);
  const len = 300 + 2 * Math.hypot(2700, 1800) + 300 + 1200 + 300;
  await volume(page, (2400 * len) / 1e9);
  await expect(page.getByTestId('prop-form-method')).toContainText('3D 경로');
  await settled(page);
  await page.evaluate(() => (window as any).__openbim.viewport.fit());
  await page.waitForTimeout(100);
  await page.screenshot({ path: 'test-results/path3d-rail.png' });
  // 경로 편집: 끝 점 지우기 → 짧아짐, 형상 id 유지
  const id = (await form(page)).id;
  await rb(page, 'ip-editPath');
  await page.getByTestId('prop-p3-6-del').click();
  await page.keyboard.press('Enter');
  await volume(page, (2400 * (len - Math.hypot(2700, 1800))) / 1e9);
  expect((await form(page)).id).toBe(id);
  // 완료·IFC
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-volume')).toContainText('m³', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await rb(page, 'ifc');
  await expect(page.getByTestId('ifc-text')).toHaveValue(/IFCTRIANGULATEDFACESET/, { timeout: 20_000 });
});

test('마우스: 꼭짓점 스냅, Z축 방향, 단면 취소하면 경로로, 참 없이 꺾여도 만들어짐', async ({ page }) => {
  test.setTimeout(90_000);
  // 계단 대신 높이가 다른 상자 둘
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    const box = (x: number, y: number, h: number) => o.app.run({ command: 'extrusion.create', args: { levelId, profile: [[x, y], [x + 1000, y], [x + 1000, y + 1000], [x, y + 1000]], height: h } });
    box(0, 0, 500);
    box(3000, 0, 1500);
    o.viewport.fit();
  });
  await rb(page, 'ip-sweep');
  await rb(page, 'sk-path3d');
  await click(page, 1000, 0, 500, 4); // 4 px 벗어나도 꼭짓점에
  await click(page, 3000, 0, 1500, 4);
  expect(await points(page)).toEqual([[1000, 0, 500], [3000, 0, 1500]]);
  // 마지막 점에서 위로 (Z축에 붙음)
  await click(page, 3000, 0, 2300, 5);
  const p = (await points(page)).at(-1);
  expect(p.slice(0, 2)).toEqual([3000, 0]);
  expect(Math.abs(p[2] - 2300)).toBeLessThanOrEqual(20);
  await page.keyboard.press('Control+z');
  await type(page, '@0,2000,1000');
  await page.keyboard.press('Escape'); // 그리기 멈춤 — 점은 남음
  expect(await points(page)).toHaveLength(3);
  await page.keyboard.press('Enter');
  await rb(page, 'cancel'); // 단면 취소 → 경로로
  expect(await points(page)).toHaveLength(3);
  await page.keyboard.press('Enter');
  await settled(page);
  await rail(page);
  await volume(page, (2400 * 2 * Math.hypot(2000, 1000)) / 1e9);
  await expect(page.getByTestId('prop-form-bad')).toHaveCount(0);
});

test('평면에서 그린 경로를 3D로 가져가 높이만 주기, 모서리에서 3D 경로', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'ip-sweep');
  await rb(page, 'tool-line');
  await type(page, '0,0', '3000,0', '3000,2000');
  await rb(page, 'sk-path3d');
  expect(await points(page)).toEqual([[0, 0, 0], [3000, 0, 0], [3000, 2000, 0]]);
  await page.getByTestId('prop-p3-0-split').click(); // 첫 변 가운데에 점
  await page.getByTestId('prop-p3-2-z').fill('900');
  await page.getByTestId('prop-p3-2-z').press('Enter');
  await page.getByTestId('prop-p3-3-z').fill('900');
  await page.getByTestId('prop-p3-3-z').press('Enter');
  expect(await points(page)).toEqual([[0, 0, 0], [1500, 0, 0], [3000, 0, 900], [3000, 2000, 900]]);
  await page.keyboard.press('Enter');
  await settled(page);
  await rail(page);
  await volume(page, (2400 * (1500 + Math.hypot(1500, 900) + 2000)) / 1e9);
  await rb(page, 'ip-finish');
  await page.keyboard.press('Escape');
  // 상자의 앞 윗변 + 수직 모서리 + 아래 옆변 = 세 면에 걸친 경로
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[6000, 0], [8000, 0], [8000, 2000], [6000, 2000]], height: 1000 } });
    o.app.select(null);
    o.viewport.fit();
  });
  await rb(page, 'inPlace');
  await rb(page, 'ip-sweep');
  await rb(page, 'sk-pickEdges');
  await click(page, 7000, 0, 1000);
  await click(page, 8000, 0, 500);
  await click(page, 8000, 1000, 0);
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('3D 경로로 가져옴');
  expect(await points(page)).toHaveLength(4);
  await page.keyboard.press('Enter');
  await settled(page);
  await rail(page);
  await volume(page, (2400 * 5000) / 1e9);
});
