import { expect, test, type Page } from '@playwright/test';

// 이동 · 복사 · 대칭 + 여러 개 선택: 실제 마우스·키보드로 (3D 요소와 스케치 곡선)

const count = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').length);
const undoLabel = (page: Page) => page.evaluate(() => (window as any).__openbim.store.undoLabel ?? null);
const selection = (page: Page) => page.evaluate(() => (window as any).__openbim.app.selection.length);
const outers = (page: Page) =>
  page.evaluate(() => (window as any).__openbim.store.query().all('element').map((e: any) => e.recipe.profile.outer));

async function planView(page: Page, cx: number, cy: number, half: number) {
  await page.evaluate(([x, y, h]) => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 2;
    v.view.phi = Math.PI / 2 - 1e-4;
    v.view.target.set(x, y, 0);
    v.view.halfHeight = h;
    v.updateCamera();
  }, [cx, cy, half]);
}

async function screen(page: Page, x: number, y: number, z = 0) {
  return page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z]);
}

async function typeValue(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

async function clickAt(page: Page, x: number, y: number, z = 0, modifiers: ('Control')[] = []) {
  const p = await screen(page, x, y, z);
  await page.mouse.move(p.x, p.y);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(p.x, p.y);
  for (const m of modifiers) await page.keyboard.up(m);
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const a = await screen(page, ...from);
  const b = await screen(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();

/** 직사각형 (0,0)-(3000,2000)과 원 (6000,1000) R1000 */
async function twoElements(page: Page) {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-rect');
  await typeValue(page, '0,0');
  await typeValue(page, '3000,2000');
  await rb(page, 'tool-circle');
  await typeValue(page, '6000,1000');
  await typeValue(page, '1000');
  await rb(page, 'finish');
  await page.keyboard.press('Escape');
  expect(await count(page)).toBe(2);
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await planView(page, 4000, 2000, 7000);
});

test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('박스 선택(윈도우·크로싱), Ctrl+클릭', async ({ page }) => {
  await twoElements(page);
  await drag(page, [-1000, 3000], [8000, -1000]); // 왼→오: 둘 다 완전히 안
  expect(await selection(page)).toBe(2);
  await page.keyboard.press('Escape');
  await drag(page, [8000, 3000], [-1000, 1500]); // 왼→오가 아니어도 걸치면 (크로싱)
  expect(await selection(page)).toBe(2);
  await drag(page, [1000, 3000], [-1000, -1000]); // 왼→오 아님: 크로싱이 직사각형만 걸침
  expect(await selection(page)).toBe(1);
  await page.keyboard.press('Escape');
  await drag(page, [-500, 3000], [4000, -500]); // 윈도우가 직사각형만 감쌈
  expect(await selection(page)).toBe(1);
  await clickAt(page, 6000, 1000, 3000, ['Control']);
  expect(await selection(page)).toBe(2);
  await clickAt(page, 6000, 1000, 3000, ['Control']);
  expect(await selection(page)).toBe(1);
  await expect(page.getByTestId('status-hint')).toContainText('선택됨');
});

test('이동(MV): 끝점 스냅 기준점 + 숫자 거리, 실행 취소 1단계', async ({ page }) => {
  await twoElements(page);
  await drag(page, [-1000, 3000], [8000, -1000]);
  await page.keyboard.type('MV');
  await expect(page.getByTestId('status-hint')).toContainText('기준점');
  await clickAt(page, 0, 0); // 직사각형 꼭짓점에 스냅
  const up = await screen(page, 0, 2500);
  await page.mouse.move(up.x, up.y);
  await typeValue(page, '5000');
  expect(await undoLabel(page)).toBe('이동');
  const o = await outers(page);
  expect(o[0][0]).toEqual([0, 5000]);
  await page.keyboard.press('Control+z');
  expect((await outers(page))[0][0]).toEqual([0, 0]);
});

test('복사(CO) 다중: 클릭마다 원본을 기준점에서 옮긴 자리에 복사', async ({ page }) => {
  await twoElements(page);
  await clickAt(page, 1500, 1000, 3000);
  await rb(page, 'op-copy');
  await page.getByTestId('opt-multiple').check();
  await typeValue(page, '0,0');
  await typeValue(page, '@0,3000');
  await typeValue(page, '@0,6000');
  await page.keyboard.press('Escape'); // 기준점 다시
  await page.keyboard.press('Escape'); // 도구 끝
  expect(await count(page)).toBe(4);
  const ys = (await outers(page)).map((o: number[][]) => Math.min(...o.map((p) => p[1]!))).sort((a: number, b: number) => a - b);
  expect(ys).toEqual([0, 1000, 3000, 6000]); // 원은 지름 양 끝 꼭짓점 두 개라 최소 y = 1000
  await page.getByTestId('opt-multiple').waitFor({ state: 'detached' });
});

test('대칭 - 축 그리기(복사) · 축 선택(원본 이동)', async ({ page }) => {
  await twoElements(page);
  await clickAt(page, 6000, 1000, 3000);
  await page.keyboard.type('DM');
  await typeValue(page, '8000,0');
  await typeValue(page, '8000,1000');
  expect(await count(page)).toBe(3);
  expect(await undoLabel(page)).toBe('대칭');
  // 복사본(선택됨)이 x = 10000 중심
  const mirrored = await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    return store.query().get(app.selection[0], 'element').recipe.profile.outer.map((p: number[]) => p[0]);
  });
  expect(Math.min(...mirrored)).toBeCloseTo(9000, 2);

  // 직사각형을 자기 왼쪽 모서리에 대해 원본 대칭 (복사 끔)
  await page.keyboard.press('Escape');
  await clickAt(page, 1500, 1000, 3000);
  await page.keyboard.type('MM');
  await page.getByTestId('opt-mirror-copy').uncheck();
  const edge = await screen(page, 0, 1000, 3000);
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.click(edge.x, edge.y);
  expect(await count(page)).toBe(3);
  const xs = await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    return store.query().get(app.selection[0], 'element').recipe.profile.outer.map((p: number[]) => p[0]);
  });
  expect(Math.min(...xs)).toBe(-3000);
  expect(Math.max(...xs)).toBe(0);
});

test('스케치: 박스로 루프 두 개 → 이동 · 복사 · 대칭, 세션 실행 취소', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-line');
  for (const loop of [['0,0', '1000,0', '1000,1000', '0,1000'], ['2000,0', '3000,0', '3000,1000', '2000,1000']]) {
    for (const p of loop) await typeValue(page, p);
    await page.keyboard.press('Enter');
  }
  await rb(page, 'tool-modify');
  await drag(page, [-500, 1500], [3500, -500]);
  await expect(page.getByTestId('status-hint')).toContainText('8개 선택됨'); // 변 단위: 직사각형 둘 = 선 8개
  const loops = () => page.evaluate(() => (window as any).__openbim.app.sketch.session.state.loops.length);
  const minY = () => page.evaluate(() => Math.min(...(window as any).__openbim.app.sketch.session.state.loops.flat().map((p: number[]) => p[1])));
  // 이동
  await page.keyboard.type('MV');
  await typeValue(page, '0,0');
  await typeValue(page, '@0,-2000');
  expect(await minY()).toBe(-2000);
  // 다시 선택 → 복사
  await drag(page, [-500, -500], [3500, -2500]);
  await page.keyboard.type('CO');
  await typeValue(page, '0,0');
  await typeValue(page, '@0,3000');
  expect(await loops()).toBe(4);
  // 첫 루프(아래 변에 올리고 Tab = 이어진 선 모두) → 대칭(복사) 축 x = -1000
  const e = await screen(page, 500, -2000);
  await page.mouse.move(e.x, e.y);
  await page.keyboard.press('Tab');
  await page.mouse.click(e.x, e.y);
  await expect(page.getByTestId('status-hint')).toContainText('선 4개 선택됨');
  await page.keyboard.type('DM');
  await typeValue(page, '-1000,0');
  await typeValue(page, '-1000,1000');
  expect(await loops()).toBe(5);
  // 스케치 안 실행 취소: 대칭 → 복사 순으로 되돌림
  await page.keyboard.press('Control+z');
  expect(await loops()).toBe(4);
  await page.keyboard.press('Control+z');
  expect(await loops()).toBe(2);
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Control+y');
  await rb(page, 'finish');
  expect(await count(page)).toBe(5);
  expect(await undoLabel(page)).toBe('익스트루전 만들기');
});
