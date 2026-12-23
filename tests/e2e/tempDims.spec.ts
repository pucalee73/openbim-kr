import { expect, test, type Page } from '@playwright/test';

// 선 단위 간격띄우기(Tab = 이어진 선 전체)와 클릭해서 고치는 임시 치수

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const at = (page: Page, x: number, y: number, dx = 0, dy = 0) =>
  page.evaluate(([x, y, dx, dy]) => {
    const o = (window as any).__openbim;
    const r = o.viewport.canvas.getBoundingClientRect();
    const q = o.viewport.toScreen(x, y, o.app.sketch.z);
    return { x: r.left + q.x + dx!, y: r.top + q.y + dy! };
  }, [x, y, dx, dy]);
const click = async (page: Page, x: number, y: number, dx = 0, dy = 0) => {
  const q = await at(page, x, y, dx, dy);
  await page.mouse.move(q.x - 1, q.y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y);
};
const curves = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__openbim.app.sketch.session.state;
    const f = (l: any) => l.map((v: any) => [v[0], v[1]]);
    return { loops: s.loops.map(f), opens: s.opens.map(f) };
  });
const top = (page: Page) =>
  page.evaluate(() => {
    const o = (window as any).__openbim;
    o.viewport.view.theta = -Math.PI / 2;
    o.viewport.view.phi = Math.PI / 2 - 1e-4;
    o.viewport.view.halfHeight = 3000;
    o.viewport.view.target.set(2000, 1500, 0);
    o.viewport.updateCamera();
    o.app.sketch.redraw();
  });
const dim = async (page: Page, role: string, text: string, value: string) => {
  await page.getByTestId(`dim-${role}`).filter({ hasText: text }).first().click();
  await expect(page.getByTestId('num-input')).toBeVisible();
  await page.keyboard.type(value); // 전체 선택돼 있어 바로 덮어쓴다
  await page.keyboard.press('Enter');
};

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await type(page, '0,0', '4000,3000');
  await top(page);
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('간격띄우기: 선 하나씩 커서 쪽으로, Tab이면 전체, 복사를 끄면 옮기기', async ({ page }) => {
  await rb(page, 'tool-offset');
  await click(page, 2000, 0, 0, 4); // 아래 변 바로 아래쪽
  await expect(page.getByTestId('toast')).toHaveText('100 mm 간격띄우기');
  let c = await curves(page);
  expect(c.loops.length).toBe(1);
  expect(c.opens).toEqual([[[0, -100], [4000, -100]]]);
  // 같은 자리에 또 그리지는 않는다
  await click(page, 1000, 0, 0, 4);
  await expect(page.getByTestId('toast')).toHaveText('그 자리에 이미 선이 있습니다');
  // 거리 바꾸고 위쪽(안쪽)으로
  await type(page, '500');
  await click(page, 2000, 0, 0, -4);
  c = await curves(page);
  expect(c.opens).toContainEqual([[0, 500], [4000, 500]]);
  // Tab = 이어진 선 전체
  const q = await at(page, 4000, 1500, 4, 0);
  await page.mouse.move(q.x - 1, q.y);
  await page.mouse.move(q.x, q.y);
  await page.keyboard.press('Tab');
  await page.screenshot({ path: 'test-results/offset-chain.png' });
  await page.mouse.click(q.x, q.y);
  c = await curves(page);
  expect(c.loops.length).toBe(2);
  expect(c.loops[1]).toEqual([[-500, -500], [4500, -500], [4500, 3500], [-500, 3500]]);
  await page.keyboard.press('Control+z');
  // 다음 선은 다시 하나씩, 복사 끄면 그 선이 옮겨 가고 이어진 선이 따라온다
  await page.getByTestId('opt-offset-copy').uncheck();
  await click(page, 4000, 1500, 4, 0);
  c = await curves(page);
  expect(c.loops).toEqual([[[0, 0], [4500, 0], [4500, 3000], [0, 3000]]]);
});

test('임시 치수: 선을 고르면 길이·이어진 선·간격이 뜨고, 클릭해서 값을 바꾼다', async ({ page }) => {
  await page.keyboard.press('Escape');
  await click(page, 2000, 0);
  await expect(page.getByTestId('dim-own')).toHaveText('4000');
  await expect(page.getByTestId('dim-next')).toHaveText(['3000', '3000']);
  await expect(page.getByTestId('dim-gap')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/temp-dims.png' });
  // 세로선의 이름표가 선을 덮지 않아 그대로 끌 수 있다
  const lbl = (await page.getByTestId('dim-next').last().boundingBox())!;
  expect(lbl.x - (await at(page, 4000, 1500)).x).toBeGreaterThan(8);
  // 자기 길이 → 오른쪽 변이 움직이고 선택은 그대로
  await dim(page, 'own', '4000', '4200');
  expect((await curves(page)).loops[0]).toEqual([[0, 0], [4200, 0], [4200, 3000], [0, 3000]]);
  await expect(page.getByTestId('dim-own')).toHaveText('4200');
  // 이어진 선 → 고른 아래 변이 내려간다
  await dim(page, 'next', '3000', '3300');
  expect((await curves(page)).loops[0]).toEqual([[0, -300], [4200, -300], [4200, 3000], [0, 3000]]);
  // 실행 취소 1단계
  await page.keyboard.press('Control+z');
  expect((await curves(page)).loops[0]![0]).toEqual([0, 0]);
  await expect(page.getByTestId('dim-own')).toHaveCount(0);
  // Esc·잘못된 값은 그대로
  await click(page, 2000, 0);
  await page.getByTestId('dim-own').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('num-input')).toBeHidden();
  await dim(page, 'own', '4200', '-5');
  await expect(page.getByTestId('toast')).toHaveText('0보다 큰 숫자를 넣으세요');
  expect((await curves(page)).loops[0]![1]).toEqual([4200, 0]);
  // 이동 도구를 켜면 숨는다
  await rb(page, 'sk-op-move');
  await expect(page.getByTestId('dim-own')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
});

test('간격 치수: 안에 띄운 선을 골라 아래 변까지의 거리로 옮긴다. 원은 반지름', async ({ page }) => {
  await rb(page, 'tool-offset');
  await type(page, '700');
  await click(page, 2000, 0, 0, -4);
  await rb(page, 'tool-circle');
  await type(page, '3000,2000', '400');
  await page.keyboard.press('Escape');
  await click(page, 2600, 700);
  await expect(page.getByTestId('dim-gap')).toHaveText(['700', '2300']);
  await page.screenshot({ path: 'test-results/temp-gap.png' });
  await dim(page, 'gap', '700', '1000');
  expect((await curves(page)).opens).toEqual([[[0, 1000], [4000, 1000]]]);
  await expect(page.getByTestId('dim-gap').filter({ hasText: '1000' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await click(page, 3000, 2400);
  await expect(page.getByTestId('dim-own')).toHaveText('R 400');
  await dim(page, 'own', 'R 400', '250');
  await expect(page.getByTestId('dim-own')).toHaveText('R 250');
});
