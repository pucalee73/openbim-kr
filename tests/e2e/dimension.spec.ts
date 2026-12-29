import { expect, test, type Page } from '@playwright/test';

// 치수: 클릭해 긋기, 모델을 따라오기, 끌어 옮기기, 유형과 글꼴, 축척, 단면도의 레벨
const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };
const texts = (page: Page) => page.getByTestId('dimension').evaluateAll((l) => l.map((g) => [...g.querySelectorAll('text')].map((t) => t.textContent)));
/** 모델 좌표 → 화면 좌표 */
const at = (page: Page, p: number[]) => app(page, (o, p) => { const s = o.viewport.toScreen(...p); const r = o.viewport.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; }, p);
const click = async (page: Page, p: number[]) => { const s = await at(page, p); await page.mouse.move(s.x, s.y); await page.mouse.click(s.x, s.y); };
const look = (page: Page, target: number[], half: number) => app(page, (o, a) => { const v = o.viewport; v.view.target.set(a[0][0], a[0][1], a[0][2]); v.view.halfHeight = a[1]; v.updateCamera(); }, [target, half]);

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

/** 외벽 상자 6000 × 4000, 앞벽에 창 하나 */
const house = (page: Page) => app(page, (o) => {
  const q = () => o.store.query();
  const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
  const l = q().levels()[0].id;
  const up = run('level.create', { elevation: 3300, name: '2층' }).levelId;
  const typeId = q().all('type').find((t: any) => t.ifcClass === 'IfcWallType' && t.name.startsWith('외벽')).id;
  const c = [[0, 0], [0, 4000], [6000, 4000], [6000, 0]];
  const walls = run('wall.create', { levelId: l, typeId, topLevelId: up, lines: c.map((a, i) => ({ a, b: c[(i + 1) % 4] })) }).elementIds;
  const win = run('opening.place', { hostId: walls[3], typeId: q().familyTypes(q().families('window').find((f: any) => f.name === '고정창').id).find((t: any) => t.values.W === 1200).id, at: [2500, 0] }).elementId;
  return { walls, win, up, slab: run('floor.create', { levelId: up, typeId: q().all('type').find((t: any) => t.ifcClass === 'IfcSlabType').id, profiles: [{ profile: [[-100, -100], [6100, -100], [6100, 4100], [-100, 4100]] }] }).elementIds[0] };
});

test('평면도: 구조 중심과 창의 끝을 이어 긋고, 창을 옮기면 숫자가 따라간다. 끌어 옮기고 지운다', async ({ page }) => {
  const { win } = await house(page);
  await press(page, 'di');
  await expect(page.getByTestId('toast')).toContainText('평면도');
  await page.getByTestId('browser-view-레벨 1').click();
  await look(page, [3000, 1500, 0], 4200);
  await page.getByTestId('rb-dimension').click();
  await page.getByTestId('opt-dim-pick').selectOption('center');
  await click(page, [0, 2000, 0]);
  await expect(page.getByText('다음 자리 클릭')).toBeVisible();
  await click(page, [1900, 0, 0]);
  await click(page, [3100, 0, 0]);
  await click(page, [6000, 2000, 0]);
  await click(page, [3000, -1200, 0]);
  await expect.poll(() => texts(page)).toEqual([['1,900', '1,200', '2,900']]);
  // 전체 치수 한 줄 더, 세로는 구조면으로
  await click(page, [0, 2000, 0]);
  await click(page, [6000, 2000, 0]);
  await click(page, [3000, -1900, 0]);
  await page.getByTestId('opt-dim-pick').selectOption('core');
  await click(page, [3000, 4100, 0]);
  await click(page, [4500, 100, 0]);
  await page.screenshot({ path: 'test-results/dimension-draft.png' });
  await click(page, [7300, 2000, 0]);
  await expect.poll(() => texts(page)).toEqual([['1,900', '1,200', '2,900'], ['6,000'], ['4,000']]);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'test-results/dimension-plan.png' });

  await app(page, (o, id) => o.executor.execute({ command: 'opening.edit', args: { elementId: id, at: [3500, 0] } }), win);
  await expect.poll(async () => (await texts(page))[0]).toEqual(['2,900', '1,200', '1,900']);

  // 고르고 끌어 옮긴다
  const p = await at(page, [500, -1900, 0]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x, p.y + 40, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('prop-dim-values')).toContainText('6,000');
  expect(await app(page, (o) => o.store.query().all('dimension')[1].through[1])).toBeLessThan(-2100);
  await page.keyboard.press('Control+z');
  expect(await app(page, (o) => o.store.query().all('dimension')[1].through[1])).toBeGreaterThan(-2000);
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('dimension')).toHaveCount(2);
  // 다른 뷰에는 보이지 않는다
  await page.getByTestId('browser-view-3D 뷰').click();
  await expect(page.getByTestId('dimension')).toHaveCount(0);
});

test('단면도: 레벨과 슬라브 밑면을 잰다', async ({ page }) => {
  await house(page);
  await app(page, (o) => o.app.openView(o.executor.execute({ command: 'view.create', args: { viewType: 'section', line: [[-2000, 2000], [8000, 2000]], depth: 3000, name: '단면 A' } }).result.viewId));
  await look(page, [3000, 2000, 1700], 2800);
  await press(page, 'di');
  await click(page, [-1200, 2000, 0]);
  await click(page, [3000, 2000, 3030]);
  await click(page, [-1200, 2000, 3300]);
  await click(page, [-900, 2000, 1500]);
  await expect.poll(() => texts(page)).toEqual([['3,030', '270']]);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('rb-dimension')).not.toHaveClass(/on/);
  await page.screenshot({ path: 'test-results/dimension-section.png' });
});

test('유형: 글꼴과 크기를 고치면 모두 바뀌고, 축척을 바꾸면 화면에서 커진다', async ({ page }) => {
  await house(page);
  await page.getByTestId('browser-view-레벨 1').click();
  await look(page, [3000, 1500, 0], 4200);
  await app(page, (o) => {
    const q = o.store.query();
    const [a, , c] = q.all('element').filter((e: any) => e.recipe.kind === 'wall').map((e: any) => e.id);
    o.executor.execute({ command: 'dimension.create', args: { viewId: o.app.activeView().id, refs: [a, c].map((id) => ({ kind: 'wall', id, at: 'finishExterior' })), through: [0, -1500] } });
  });
  const font = () => page.getByTestId('dimension').locator('text').evaluate((t) => getComputedStyle(t).fontFamily + '|' + getComputedStyle(t).fontSize);
  await expect.poll(font).toContain('BIMBLY Pretendard');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some((f) => f.family.includes('BIMBLY Pretendard') && f.status === 'loaded'))).toBe(true);
  const px = async () => Number((await font()).split('|')[1]!.replace('px', ''));
  // 글꼴을 읽으면 다시 그리고, 그 순간에는 크기가 0으로 읽힌다: 확인한 바로 그 값을 쓴다
  let size = 0;
  await expect.poll(async () => (size = await px())).toBeGreaterThan(5);
  await page.getByTestId('prop-view-scale').fill('50');
  await page.getByTestId('prop-view-scale').press('Enter');
  await expect.poll(px).toBeCloseTo(size / 2, 1);
  await page.getByTestId('dimension').locator('text').click({ force: true });
  await page.getByTestId('dim-edit-type').click();
  await page.getByTestId('dt-copy').click();
  await page.getByTestId('dt-font').fill('없는글꼴XYZ');
  await page.getByTestId('dt-font').press('Enter');
  await expect(page.getByTestId('dt-font-missing')).toBeVisible();
  await page.getByTestId('dt-font').fill('');
  await page.getByTestId('dt-font').press('Enter');
  await expect(page.getByTestId('dt-font-missing')).toBeHidden();
  await page.getByTestId('dt-tick').selectOption('dot');
  await page.getByTestId('dt-size').fill('4');
  await page.getByTestId('dt-size').press('Enter');
  await page.screenshot({ path: 'test-results/dimension-type.png' });
  await page.getByTestId('dt-close').click();
  expect(await app(page, (o) => o.store.query().dimensionTypes().map((x: any) => [x.textSize, x.tick]))).toEqual([[2.5, 'slash'], [4, 'dot']]);
  // 고른 치수를 새 유형으로
  await page.getByTestId('prop-dim-type').selectOption({ index: 1 });
  await expect.poll(px).toBeCloseTo((size / 2) * 1.6, 1);
});
