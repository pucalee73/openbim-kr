import { expect, test, type Page } from '@playwright/test';

// 바닥: 벽 바깥선으로 그리고, 콘크리트끼리 이어지고, 유형·구멍·따라오기

const at = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => {
    const { viewport: v } = (window as any).__openbim;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, 0);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y] as const);
const click = async (page: Page, x: number, y: number, button: 'left' | 'right' = 'left') => {
  const q = await at(page, x, y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y, { button });
};
const key = async (page: Page, s: string) => {
  for (const k of s) await page.keyboard.press(k);
};
const run = (page: Page, command: string, args: object) =>
  page.evaluate(([command, args]) => {
    const r = (window as any).__openbim.executor.execute({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  }, [command, args] as const);
const floors = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').filter((e: any) => e.recipe.kind === 'floor'));
/** 두 층 외벽 */
const house = (page: Page) =>
  page.evaluate(() => {
    const { store, executor } = (window as any).__openbim;
    const go = (command: string, args: object) => {
      const r = executor.execute({ command, args });
      if (!r.ok) throw new Error(JSON.stringify(r));
      return r.result;
    };
    go('level.create', { elevation: 3300, name: '레벨 2' });
    const [l1, l2] = store.query().levels().map((l: any) => l.id);
    const typeId = store.query().all('type').find((x: any) => x.ifcClass === 'IfcWallType').id;
    const lines = [{ a: [0, 0], b: [0, 4000] }, { a: [0, 4000], b: [6000, 4000] }, { a: [6000, 4000], b: [6000, 0] }, { a: [6000, 0], b: [0, 0] }];
    go('wall.create', { levelId: l1, typeId, lines, topLevelId: l2 });
    const up = go('wall.create', { levelId: l2, typeId, lines, height: 2700 }).elementIds;
    return { l1, l2, up };
  });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate(() => {
    const { viewport: v } = (window as any).__openbim;
    v.view.target.set(3000, 2000, 0);
    v.view.halfHeight = 3500;
    v.updateCamera();
  });
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('SB로 사각형 경계와 구멍을 그리면 바닥 하나, 더블클릭으로 고친다', async ({ page }) => {
  await key(page, 'sb');
  await expect(page.getByTestId('prop-floor-thickness')).toContainText('270');
  await page.getByTestId('rb-tool-rect').click();
  await click(page, 0, 0);
  await click(page, 6000, 4000);
  await click(page, 2000, 1000);
  await click(page, 3000, 2000);
  await page.getByTestId('rb-finish').click();
  const [f] = await floors(page);
  expect(f.ifcClass).toBe('IfcSlab');
  expect(f.recipe.profile.holes).toHaveLength(1);
  await expect(page.getByTestId('prop-footprintArea')).toContainText('23.0000');
  await expect(page.getByTestId('prop-volume')).toContainText('6.2100');
  await page.getByTestId('floor-edit-sketch').click();
  await expect(page.getByTestId('floor-from-walls')).toHaveCount(0);
  const base = page.getByTestId('prop-sk-base');
  await base.fill('-50');
  await base.press('Enter');
  await page.getByTestId('rb-finish').click();
  const [g] = await floors(page);
  expect(g.id).toBe(f.id);
  expect(g.params.baseOffset).toBe(-50);
  expect(g.recipe.profile.holes).toHaveLength(1);
});

test('[벽 바깥선으로]: 단면에서 벽과 슬라브의 콘크리트 사이에 선이 없다', async ({ page }) => {
  const { l2 } = await house(page);
  await page.getByTestId('browser-view-레벨 2').click();
  await key(page, 'sb');
  await page.getByTestId('floor-from-walls').click();
  await expect(page.getByTestId('prop-loops')).toContainText('1');
  await page.getByTestId('rb-finish').click();
  const [f] = await floors(page);
  const xs = f.recipe.profile.outer.map((p: number[]) => p[0]);
  expect([Math.min(...xs), Math.max(...xs)]).toEqual([-100, 6100]);
  // 단면도
  const viewId = (await run(page, 'view.create', { viewType: 'section', name: '단면 A', line: [[-1000, 2000], [7000, 2000]], depth: 3000 }) as any).viewId;
  expect(viewId).toBeTruthy();
  await page.getByTestId('browser-view-단면 A').click();
  await page.waitForTimeout(300);
  /** 굵은 선(콘크리트) 가운데 왼쪽 외벽 콘크리트 폭 안을 가로지르는 가로선 높이 */
  const across = () => page.evaluate(() => {
    const out: number[] = [];
    for (const l of (window as any).__openbim.app.sectionBox.outline.children) {
      if (Math.abs(l.material.linewidth - 2.5) > 0.01) continue;
      const a = l.geometry.attributes.instanceStart.data.array;
      for (let i = 0; i < a.length; i += 6) if (Math.abs(a[i + 2] - a[i + 5]) < 0.1 && Math.min(a[i], a[i + 3]) < 90 && Math.max(a[i], a[i + 3]) > -90) out.push(Math.round(a[i + 2]));
    }
    return [...new Set(out)].sort((a, b) => a - b);
  });
  expect(await across()).toEqual([0, 6000]); // 맨 아래와 맨 위뿐
  expect(l2).toBeTruthy();
});

test('바닥 유형을 복제해 고치고, 벽을 옮기면 경계가 따라간다', async ({ page }) => {
  const { up } = await house(page);
  await page.getByTestId('browser-view-레벨 2').click();
  await page.getByTestId('rb-floor').click();
  await page.getByTestId('floor-from-walls').click();
  await page.getByTestId('floor-edit-type').click();
  await expect(page.getByTestId('wall-type-dialog')).toContainText('▲ 위');
  await page.getByTestId('wt-duplicate').click();
  await page.getByTestId('wt-name').fill('거실 바닥');
  await page.getByTestId('wt-thickness-3').fill('210');
  await page.getByTestId('wt-ok').click();
  await expect(page.getByTestId('prop-floor-thickness')).toContainText('330');
  await page.getByTestId('rb-finish').click();
  expect(await page.evaluate(() => {
    const q = (window as any).__openbim.store.query();
    return q.typeOf(q.all('element').find((e: any) => e.recipe.kind === 'floor').id).name;
  })).toBe('거실 바닥');
  await run(page, 'elements.move', { ids: [up[2]], delta: [500, 0] });
  const [f] = await floors(page);
  expect(Math.max(...f.recipe.profile.outer.map((p: number[]) => p[0]))).toBe(6600);
});

test('벽으로 둘러싸인 자리가 없으면 알려 준다', async ({ page }) => {
  await key(page, 'sb');
  await page.getByTestId('floor-from-walls').click();
  await expect(page.locator('.toast, [data-testid="toast"]').first()).toContainText('둘러싸인 자리가 없습니다');
  await page.getByTestId('rb-cancel').click();
  expect(await floors(page)).toHaveLength(0);
});
