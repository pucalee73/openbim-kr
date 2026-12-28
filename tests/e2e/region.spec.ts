import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// 영역 묻기: 사각형을 그리면 그 안에 실제로 보이는 요소와 그림을 묶는다 (결정사항 2026-12-28 (10))

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
/** 앞(−Y)에서 본 모습: 판 A 뒤에 B가 가려지고, C는 떨어져 있고, 유리 G 뒤에 D가 비친다 */
const model = (page: Page) => app(page, (o) => {
  const level = o.store.query().levels()[0].id;
  const make = (x0: number, x1: number, y: number, h: number) => o.executor.execute({ command: 'extrusion.create', args: { levelId: level, profile: [[x0, y], [x1, y], [x1, y + 100], [x0, y + 100]], height: h } }).result.elementId as string;
  const ids = { A: make(0, 2000, 0, 3000), B: make(500, 1500, 2000, 2000), C: make(3000, 4000, 0, 3000), G: make(5000, 6000, 0, 3000), D: make(5200, 5800, 2000, 2000) };
  const glass = o.store.query().materials().find((m: any) => m.transparency > 0).id;
  o.executor.execute({ command: 'elements.setMaterial', args: { ids: [ids.G], materialId: glass } });
  Object.assign(o.viewport.view, { theta: -Math.PI / 2, phi: 0, halfHeight: 3000 });
  o.viewport.view.target.set(3000, 0, 1500);
  o.viewport.updateCamera();
  return ids;
});
/** 모델의 두 점(X, Z)을 모서리로 하는 사각형을 끈다 */
const drag = async (page: Page, a: [number, number], b: [number, number]) => {
  const at = ([x, z]: [number, number]) => app(page, (o, p) => { const r = o.viewport.canvas.getBoundingClientRect(); const q = o.viewport.toScreen(p[0], 0, p[1]); return [r.left + q.x, r.top + q.y]; }, [x, z]) as Promise<[number, number]>;
  await page.mouse.move(...(await at(a)));
  await page.mouse.down();
  await page.mouse.move(...(await at(b)), { steps: 3 });
  await page.mouse.up();
};
const region = (page: Page) => app(page, (o) => { const r = o.app.region.current(); return r && { state: r.state, memo: r.memo, elements: r.data.elements }; }) as Promise<{ state: string; memo: string; elements: any[] } | null>;

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('보이는 요소만 담는다. 가려진 것은 빼고, 유리 너머는 따로 센다', async ({ page }) => {
  const id = await model(page);
  await page.getByTestId('view-region').click();
  await expect(page.getByTestId('region-hint')).toBeVisible();
  await drag(page, [-300, 3200], [4500, 100]);
  await expect(page.getByTestId('region-hint')).toBeHidden();
  await expect(page.getByTestId('region-count')).toHaveText('보이는 요소 2개');
  let r = (await region(page))!;
  expect(r.elements.map((e) => e.id)).toEqual([id.A, id.C]); // 넓게 보이는 순서
  // 4800 × 3100 가운데 A 2000 × 2900, C 1000 × 2900
  expect(r.elements[0].sharePct).toBeGreaterThan(37);
  expect(r.elements[0].sharePct).toBeLessThan(41);
  expect(r.elements[0].bbox).toEqual({ min: [0, 0, 0], max: [2000, 100, 3000] });
  // 보이는 점은 앞면 위
  expect(r.elements[0].point[1]).toBe(0);
  expect(Math.abs(r.elements[0].point[0] - 1000)).toBeLessThan(30);
  // 고른 것은 바뀌지 않는다
  expect(await app(page, (o) => o.app.selection.length)).toBe(0);

  await page.keyboard.press('Escape'); // 메모 칸에서 나옴
  await page.keyboard.press('a');
  await page.keyboard.press('q');
  await drag(page, [4900, 3100], [6100, 100]);
  r = (await region(page))!;
  expect(r.elements.map((e) => e.id)).toEqual([id.G, id.D]);
  expect(r.elements[0].sharePct).toBeGreaterThan(70);
  expect(r.elements[1]).toMatchObject({ sharePct: 0 });
  expect(r.elements[1].throughGlassPct).toBeGreaterThan(25);

  // 빈 곳
  await page.keyboard.press('Escape');
  await page.getByTestId('view-region').click();
  await drag(page, [2200, 2000], [2800, 1000]);
  await expect(page.getByTestId('region-count')).toContainText('요소가 없습니다');
});

test('단면 상자로 자르면 잘린 안쪽이 보인다', async ({ page }) => {
  const id = await model(page);
  await app(page, (o) => o.executor.execute({ command: 'view.edit', args: { viewId: o.app.activeView().id, sectionBox: { min: [-500, 1000, -500], max: [7000, 3000, 4000] } } }));
  await page.getByTestId('view-region').click();
  await drag(page, [-300, 3200], [4500, 100]);
  expect((await region(page))!.elements.map((e) => e.id)).toEqual([id.B]);
});

test('메모, 복사, 카메라를 옮겼다가 그 자리로, 모델이 바뀌면 다시 그린다', async ({ page }) => {
  const id = await model(page);
  await page.getByTestId('view-region').click();
  // 그리는 동안에도 휠 드래그로 화면을 옮길 수 있다
  const box = page.getByTestId('region-box');
  const target = () => app(page, (o) => o.viewport.view.target.toArray().map(Math.round)) as Promise<number[]>;
  const c = (await page.locator('.viewport canvas').first().boundingBox())!;
  const was = await target();
  await page.mouse.move(c.x + 300, c.y + 200);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(c.x + 340, c.y + 200);
  await page.mouse.up({ button: 'middle' });
  expect(await target()).not.toEqual(was);
  await expect(page.getByTestId('region-hint')).toBeVisible();
  await drag(page, [-300, 3200], [2500, 100]);
  await expect(box).toBeVisible();
  await page.keyboard.type('여기 왜 이래?'); // 그리면 바로 메모 칸
  await page.screenshot({ path: 'test-results/region.png' });

  await page.getByTestId('region-copyText').click();
  await expect(page.getByTestId('toast')).toContainText('글을 복사');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('질문: 여기 왜 이래?');
  expect(text).toContain(`ID ${id.A}`);
  expect(text).not.toContain(id.B);
  await page.getByTestId('region-copyImage').click();
  await expect(page.getByTestId('toast')).toContainText('그림을 복사');
  const png = await page.evaluate(async () => {
    const b = await (await navigator.clipboard.read())[0]!.getType('image/png');
    const m = await createImageBitmap(b);
    return { width: m.width, height: m.height, data: btoa([...new Uint8Array(await b.arrayBuffer())].map((x) => String.fromCharCode(x)).join('')) };
  });
  expect(png.width).toBe(1800);
  writeFileSync('test-results/region-sheet.png', Buffer.from(png.data, 'base64'));

  // 카메라가 움직이면 사각형을 감추고, [그 자리로]로 돌아온다
  await expect(page.getByTestId('region-back')).toBeHidden();
  await page.mouse.move(c.x + 300, c.y + 200);
  await page.mouse.wheel(0, 300);
  await expect(box).toBeHidden();
  await page.getByTestId('region-back').click();
  await expect(box).toBeVisible();

  // 모델이 바뀌면 같은 자리를 다시 본다: A를 지우면 뒤의 B가 보인다
  await page.mouse.wheel(0, 0);
  await app(page, (o, x) => o.executor.execute({ command: 'elements.delete', args: { ids: [x] } }), id.A);
  const r = (await region(page))!;
  expect(r).toMatchObject({ state: 'redrawn', memo: '여기 왜 이래?' });
  expect(r.elements.map((e) => e.id)).toEqual([id.B]);
  await expect(page.getByTestId('region-count')).toHaveText('보이는 요소 1개');
  // 다른 뷰에서는 다시 그리지 못한다
  await page.getByTestId('browser-view-레벨 1').click();
  await expect(box).toBeHidden();
  await app(page, (o, x) => o.executor.execute({ command: 'elements.delete', args: { ids: [x] } }), id.C);
  expect((await region(page))!.state).toBe('old');
  await page.getByTestId('region-back').click();
  await expect(box).toBeVisible();

  await page.getByTestId('region-close').click();
  await expect(page.getByTestId('region-panel')).toBeHidden();
  expect(await region(page)).toBeNull();
});

test('그만두기, 너무 작은 사각형, 영어 화면', async ({ page }) => {
  await model(page);
  const button = page.getByTestId('view-region');
  await button.click();
  await expect(button).toHaveClass(/\bon$/);
  await page.keyboard.press('Escape');
  await expect(button).not.toHaveClass(/\bon$/);
  await button.click();
  await drag(page, [1000, 1000], [1010, 1010]);
  await expect(page.getByTestId('toast')).toContainText('너무 작습니다');
  await expect(page.getByTestId('region-hint')).toBeVisible(); // 다시 그릴 수 있게 그대로
  await drag(page, [-300, 3200], [2500, 100]);
  await page.getByText('English', { exact: true }).click();
  await expect(button).toHaveText('Ask');
  await expect(page.getByTestId('region-count')).toHaveText('Visible elements: 1');
  // 창 크기가 달라져도 평행 투영에서는 같은 곳에 다시 놓인다
  const corner = () => app(page, (o) => { const b = document.querySelector<HTMLElement>('[data-testid=region-box]')!; const v = o.viewport; return [b.offsetLeft, b.offsetTop].map((x, i) => Math.round(x - [v.toScreen(-300, 0, 3200).x, v.toScreen(-300, 0, 3200).y][i])); });
  for (const d of await corner()) expect(Math.abs(d)).toBeLessThanOrEqual(2);
  await page.setViewportSize({ width: 1100, height: 700 });
  await expect(page.getByTestId('region-box')).toBeVisible();
  for (const d of await corner()) expect(Math.abs(d)).toBeLessThanOrEqual(2);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByTestId('region-copyText').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).not.toMatch(/[가-힣]/);
  await page.screenshot({ path: 'test-results/region-en.png' });
});
