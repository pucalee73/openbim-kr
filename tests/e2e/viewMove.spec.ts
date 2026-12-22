import { expect, test, type Page } from '@playwright/test';

// 정면·측면으로 정렬된 뷰에서 이동·복사는 화면 기준 (가로 = 화면 오른쪽, 세로 = 높이)

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const look = async (page: Page, theta: number, phi: number) => {
  await page.evaluate(([th, ph]) => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = th;
    v.view.phi = ph;
    v.updateCamera();
    v.fit();
  }, [theta, phi] as const);
};
const FRONT = -Math.PI / 2;
const at = (page: Page, p: readonly [number, number, number]) =>
  page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, p);
const move = async (page: Page, p: readonly [number, number, number]) => {
  const q = await at(page, p);
  await page.mouse.move(q.x - 2, q.y);
  await page.mouse.move(q.x, q.y);
  return q;
};
const click = async (page: Page, p: readonly [number, number, number]) => {
  const q = await move(page, p);
  await page.mouse.click(q.x, q.y);
};
const type = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
/** 요소마다 [최소 x, 최소 y, 바닥 높이] */
const boxes = (page: Page) =>
  page.evaluate(() =>
    (window as any).__openbim.store
      .query()
      .all('element')
      .map((e: any) => [Math.min(...e.recipe.profile.outer.map((p: number[]) => p[0])), Math.min(...e.recipe.profile.outer.map((p: number[]) => p[1])), e.params.baseOffset ?? 0]),
  );

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  // 고른 상자 A와, 더 뒤에 있고 높은 상자 B
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    const box = (x: number, y: number, w: number, h: number) =>
      o.app.run({ command: 'extrusion.create', args: { levelId, profile: [[x, y], [x + w, y], [x + w, y + 1000], [x, y + 1000]], height: h } }).result.elementId;
    const a = box(0, 0, 1000, 500);
    box(3000, 4000, 1000, 2000);
    o.app.select(a);
  });
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('정면: 마우스로 위로, 다른 깊이의 꼭짓점에 스냅, 숫자, 실행 취소', async ({ page }) => {
  await look(page, FRONT, 0);
  await rb(page, 'op-move');
  await expect(page.getByTestId('status-hint')).toContainText('화면 기준');
  await click(page, [1000, 0, 0]); // A의 오른쪽 아래
  await move(page, [1000, 0, 900]);
  await page.screenshot({ path: 'test-results/view-move.png' });
  await click(page, [3000, 4000, 2000]); // 뒤쪽 B의 왼쪽 위 — 깊이는 그대로
  expect((await boxes(page))[0]).toEqual([2000, 0, 2000]);
  await page.keyboard.press('Control+z');
  expect((await boxes(page))[0]).toEqual([0, 0, 0]);
  // Ortho로 위로 끌고 숫자 = 거리
  await rb(page, 'op-move');
  await click(page, [0, 0, 0]);
  await move(page, [10, 0, 1200]);
  await type(page, '750');
  expect((await boxes(page))[0]).toEqual([0, 0, 750]);
  await rb(page, 'op-move');
  await type(page, '0,0');
  await type(page, '@-200,50.5');
  expect((await boxes(page))[0]).toEqual([-200, 0, 800.5]);
});

test('우측면·배면·비스듬한 방위: 가로는 화면 오른쪽, 복사', async ({ page }) => {
  await look(page, 0, 0); // 우측면: 오른쪽 = +Y
  await rb(page, 'op-copy');
  await type(page, '0,0');
  await type(page, '@300,3000');
  expect(await boxes(page)).toHaveLength(3);
  expect(await boxes(page)).toContainEqual([0, 300, 3000]);
  await look(page, Math.PI / 2, 0); // 배면: 오른쪽 = −X
  await rb(page, 'op-move'); // 선택은 복사본
  await type(page, '0,0');
  await type(page, '@500,0');
  expect(await boxes(page)).toContainEqual([-500, 300, 3000]);
  await look(page, FRONT + Math.PI / 4, 0);
  await rb(page, 'op-move');
  await type(page, '0,0');
  await type(page, '@1000,0');
  expect(await boxes(page)).toContainEqual([207.11, 1007.11, 3000]);
});

test('위·비스듬히 볼 때는 지금처럼 레벨 면, 도중에 뷰를 돌려도 기준점 유지', async ({ page }) => {
  await look(page, FRONT, Math.PI / 2 - 1e-4);
  await rb(page, 'op-move');
  await expect(page.getByTestId('status-hint')).not.toContainText('화면 기준');
  await type(page, '0,0');
  await type(page, '@100,200');
  expect((await boxes(page))[0]).toEqual([100, 200, 0]);
  // 3D에서 기준점을 찍고 정면으로 돌려 위로 옮김
  await look(page, FRONT + 0.6, 0.5);
  await rb(page, 'op-move');
  await click(page, [1100, 200, 500]); // 앞 오른쪽 위 꼭짓점
  await look(page, FRONT, 0);
  await expect(page.getByTestId('status-hint')).toContainText('화면 기준');
  await click(page, [3000, 4000, 2000]);
  expect((await boxes(page))[0]).toEqual([2000, 200, 1500]);
  // 정면에서 찍고 위로 돌리면 레벨 면
  await look(page, FRONT, 0);
  await rb(page, 'op-move');
  await click(page, [2000, 200, 1500]);
  await look(page, FRONT, Math.PI / 2 - 1e-4);
  await click(page, [3000, 4000, 0]);
  const b = (await boxes(page))[0];
  expect(b[0]).toBe(3000);
  expect(b[2]).toBe(1500);
  // 다중 복사 후 정상 종료
  await look(page, FRONT, 0);
  await rb(page, 'op-copy');
  await page.getByTestId('opt-multiple').check();
  await type(page, '0,0');
  await type(page, '@0,3000');
  await type(page, '@0,6000');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect((await boxes(page)).map((x: number[]) => x[2]).sort((p: number, q: number) => p - q)).toEqual([0, 1500, 4500, 7500]);
});
