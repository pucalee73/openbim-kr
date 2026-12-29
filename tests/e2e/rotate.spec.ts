import { expect, test, type Page } from '@playwright/test';

// 회전(RO): 3D 요소 · 인플레이스 형상 · 스케치 선. 그리기 중 주변 선과의 평행·직각 스냅

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const at = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, 0);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y]);
const move = async (page: Page, x: number, y: number) => {
  const q = await at(page, x, y);
  await page.mouse.move(q.x - 1, q.y);
  await page.mouse.move(q.x, q.y);
  return q;
};
const click = async (page: Page, x: number, y: number) => {
  const q = await move(page, x, y);
  await page.mouse.click(q.x, q.y);
};
const look = (page: Page, phi: number, half = 4000) =>
  page.evaluate(([phi, half]) => {
    const o = (window as any).__openbim;
    o.viewport.view.theta = -Math.PI / 2;
    o.viewport.view.phi = phi;
    o.viewport.view.halfHeight = half;
    o.viewport.view.target.set(1000, 500, 0);
    o.viewport.updateCamera();
    o.app.sketch?.redraw();
  }, [phi, half]);
const TOP = Math.PI / 2 - 1e-4;
const outer = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').map((e: any) => e.recipe.profile.outer));
const sort = (l: number[][]) => [...l].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
const addBox = (page: Page) =>
  page.evaluate(() => {
    const o = (window as any).__openbim;
    const r = o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[0, 0], [2000, 0], [2000, 1000], [0, 1000]], height: 1000 } });
    o.app.select(r.result.elementId);
  });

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

test('3D 요소: 가운데 중심으로 숫자, 중심을 옮겨 마우스로, 복사', async ({ page }) => {
  await addBox(page);
  await look(page, TOP);
  // 숫자만: 가운데(1000, 500) 둘레로 90°
  await page.keyboard.type('RO');
  await expect(page.getByTestId('status-hint')).toContainText('중심점');
  await expect(page.getByTestId('guide')).toContainText('회전 1/3');
  // 중심을 정하기 전의 각도는 받지 않는다
  await type(page, '90');
  await expect(page.getByTestId('toast')).toContainText('먼저 중심점');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('guide')).toContainText('회전 2/3');
  await type(page, '90');
  expect(sort((await outer(page))[0])).toEqual([[500, -500], [500, 1500], [1500, -500], [1500, 1500]]);
  await page.keyboard.press('Control+z');
  // 중심을 꼭짓점 (0,0)으로 → 시작선 +X → 끝선은 43.8°쯤 = 45°에 붙음
  await rb(page, 'op-rotate');
  await click(page, 0, 0);
  await click(page, 2000, 0);
  await move(page, 2000, 1920);
  await expect(page.locator('.lbl', { hasText: '45°' })).toBeVisible();
  await page.screenshot({ path: 'test-results/rotate.png' });
  await page.getByTestId('opt-rotate-copy').check();
  await click(page, 2000, 1920);
  const all = await outer(page);
  expect(all.length).toBe(2);
  expect(sort(all[0])).toEqual([[0, 0], [0, 1000], [2000, 0], [2000, 1000]]);
  expect(all[1]).toContainEqual([1414.21, 1414.21]);
  await page.keyboard.press('Control+z');
  // 정면에서는 점을 못 찍지만 숫자는 된다
  await page.evaluate(() => { const o = (window as any).__openbim; o.app.select(o.store.query().all('element')[0].id); });
  await look(page, 0);
  await rb(page, 'op-rotate');
  await page.getByTestId('opt-rotate-copy').uncheck();
  await click(page, 1500, 0);
  await expect(page.getByTestId('toast')).toContainText('중심점을 찍을 수 없습니다');
  await page.keyboard.press('Enter');
  await type(page, '-90');
  expect(sort((await outer(page))[0])).toEqual([[500, -500], [500, 1500], [1500, -500], [1500, 1500]]);
});

test('인플레이스 형상과 스케치 선', async ({ page }) => {
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await type(page, '0,0', '2000,1000');
  await look(page, TOP);
  // 스케치: 이어진 선 전체를 골라 회전
  await page.keyboard.press('Escape');
  await move(page, 1000, 0);
  await page.keyboard.press('Tab');
  await click(page, 1000, 0);
  await page.keyboard.type('RO');
  await click(page, 1000, 500); // 고른 것의 가운데에 붙는다
  await type(page, '90');
  const loop = await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.loops[0].map((v: any) => [v[0], v[1]]));
  expect(sort(loop)).toEqual([[500, -500], [500, 1500], [1500, -500], [1500, 1500]]);
  await rb(page, 'finish');
  // 형상 하나
  await page.evaluate(() => { const ip = (window as any).__openbim.app.inPlace; ip.select(ip.forms[0].id); (window as any).__openbim.app.refresh(); });
  await rb(page, 'ip-op-rotate');
  await page.keyboard.press('Enter');
  await type(page, '90');
  const f = await page.evaluate(() => (window as any).__openbim.app.inPlace.forms[0].profile.outer);
  expect(sort(f)).toEqual([[0, 0], [0, 1000], [2000, 0], [2000, 1000]]);
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => (window as any).__openbim.app.inPlace.forms[0].profile.outer)).toContainEqual([500, -500]);
});

test('선 그리기: 비스듬한 선과 평행·직각으로 붙고, Ortho를 끄면 안 붙는다', async ({ page }) => {
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-line');
  // 기울기 20°쯤의 선
  await type(page, '0,0', '2000,700');
  await page.keyboard.press('Escape');
  await look(page, TOP, 2500);
  await rb(page, 'tool-line');
  await type(page, '0,1000');
  const cross = () => page.evaluate(() => { const p = (window as any).__openbim.app.sketch.preview; return { d: p.p, kind: p.dir?.kind ?? null }; });
  await move(page, 1200, 1445); // 20.3°
  await expect(page.locator('.lbl', { hasText: '평행' })).toBeVisible();
  await page.screenshot({ path: 'test-results/dir-parallel.png' });
  let r = await cross();
  expect(Math.abs((r.d[1] - 1000) / r.d[0] - 0.35)).toBeLessThan(1e-4);
  await move(page, -340, 2000); // 직각은 109.3°
  await expect(page.locator('.lbl', { hasText: '직각' })).toBeVisible();
  r = await cross();
  expect(Math.abs(r.d[0] / (r.d[1] - 1000) + 0.35)).toBeLessThan(1e-4);
  await page.keyboard.press('F8');
  await move(page, 1200, 1445);
  expect((await cross()).kind).toBeNull();
});
