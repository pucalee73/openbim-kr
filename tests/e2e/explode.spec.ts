import { expect, test, type Page } from '@playwright/test';

// 익스플로드: 고른 벽·바닥을 구조·마감으로 나누고, 조각만 옮기고, 되돌린다

const els = (page: Page) => page.evaluate(() => { const q = (window as any).__openbim.store.query(); return q.all('element').map((e: any) => ({ id: e.id, kind: e.recipe.kind, type: q.typeOf(e.id).name, params: e.params, line: e.recipe.line })); });
const selection = (page: Page) => page.evaluate(() => [...(window as any).__openbim.app.selection]);
const select = (page: Page, ids: string[]) => page.evaluate((ids) => (window as any).__openbim.app.setSelection(ids), ids);
const house = (page: Page) =>
  page.evaluate(() => {
    const { store, executor } = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    go('level.create', { elevation: 3300, name: '레벨 2' });
    const [l1, l2] = store.query().levels().map((l: any) => l.id);
    const type = (n: string) => store.query().all('type').find((x: any) => x.name.startsWith(n)).id;
    const c = [[0, 0], [0, 5000], [8000, 5000], [8000, 0]];
    go('wall.create', { levelId: l1, typeId: type('외벽'), topLevelId: l2, lines: c.map((a, i) => ({ a, b: c[(i + 1) % 4] })) });
    go('wall.create', { levelId: l1, typeId: type('내벽'), topLevelId: l2, lines: [{ a: [5000, 0], b: [5000, 5000] }] });
    go('wall.create', { levelId: l1, typeId: type('칸막이'), topLevelId: l2, lines: [{ a: [0, 2500], b: [5000, 2500] }] });
    go('floor.create', { levelId: l1, typeId: type('주택'), profiles: [{ profile: [[-100, -100], [8100, -100], [8100, 5100], [-100, 5100]] }] });
  });
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await house(page);
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('평면도: 나눠도 그림이 그대로, 외부마감만 옮기고, 실행 취소', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await page.keyboard.press('z');
  await page.keyboard.press('f');
  await expect(page.getByTestId('rb-explode')).toBeDisabled();
  await press(page, 'xp');
  await expect(page.getByTestId('toast')).toContainText('먼저 고르세요');
  await expect(page.getByTestId('toast')).not.toHaveClass(/show/, { timeout: 10_000 });
  await page.waitForTimeout(500);
  const box = { x: 290, y: 140, width: 980, height: 500 };
  const before = await page.screenshot({ clip: box, path: 'test-results/explode-before.png' });
  const ids = (await els(page)).map((e: any) => e.id);
  await select(page, ids);
  await page.getByTestId('rb-explode').click();
  const parts = await els(page);
  expect(parts).toHaveLength(4 * 3 + 3 + 4 + 2);
  expect((await selection(page)).length).toBe(parts.length);
  await expect(page.getByTestId('toast')).toContainText('21개로 나눔');
  await select(page, []);
  await expect(page.getByTestId('toast')).not.toHaveClass(/show/, { timeout: 10_000 });
  await page.waitForTimeout(500);
  await page.mouse.move(700, 710);
  const after = await page.screenshot({ clip: box, path: 'test-results/explode-after.png' });
  // 다른 화소의 비율
  const diff = await page.evaluate(async ([a, b]) => {
    const px = async (s: string) => { const im = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob()); const c = new OffscreenCanvas(im.width, im.height).getContext('2d')!; c.drawImage(im, 0, 0); return c.getImageData(0, 0, im.width, im.height).data; };
    const [x, y] = [await px(a!), await px(b!)];
    let n = 0;
    for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i]! - y[i]!) > 40) n++;
    return n / (x.length / 4);
  }, [before.toString('base64'), after.toString('base64')]);
  expect(diff).toBeLessThan(0.002);
  // 외부마감 하나만 골라 옮긴다
  const ext = parts.find((p: any) => p.type.startsWith('외부마감'))!;
  await select(page, [ext.id]);
  await expect(page.getByTestId('prop-wall-parts')).toContainText('외부마감');
  await expect(page.getByTestId('prop-wall-location')).toHaveValue('');
  await page.screenshot({ path: 'test-results/explode-piece.png' });
  await page.evaluate((id) => (window as any).__openbim.app.run({ command: 'elements.move', args: { ids: [id], delta: [-600, 0] } }), ext.id);
  const moved = await els(page);
  expect(moved.filter((e: any, i: number) => JSON.stringify(e.line) !== JSON.stringify(parts[i].line)).map((e: any) => e.id)).toEqual([ext.id]);
  await page.screenshot({ path: 'test-results/explode-moved.png' });
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect((await els(page)).map((e: any) => e.id)).toEqual(ids);
});

test('3D: 단축키로 바닥을 나눠 마감만 옮기고, 필터로 본다', async ({ page }) => {
  await page.keyboard.press('z');
  await page.keyboard.press('f');
  const list = await els(page);
  await select(page, list.map((e: any) => e.id));
  await press(page, 'xp');
  await expect.poll(async () => (await els(page)).length).toBe(21);
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const q = o.store.query();
    const at = (p: string) => q.all('element').filter((e: any) => q.typeOf(e.id).name.startsWith(p) && q.typeOf(e.id).ifcClass === 'IfcWallType').map((e: any) => e.id);
    o.app.run({ command: 'elements.move', args: { ids: at('외부마감'), delta: [0, 0, 1500] } });
    o.app.setSelection([]);
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/explode-3d.png' });
  expect(await selection(page)).toEqual([]);
});
