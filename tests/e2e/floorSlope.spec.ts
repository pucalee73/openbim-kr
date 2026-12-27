import { expect, test, type Page } from '@playwright/test';

// 바닥의 경사 화살표와 높이 점: 그리기, 숫자, 끌기, 접는 선, 두께가 변하는 층, 단면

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

/** 사각 바닥 하나를 만들고 고른다 */
const slab = async (page: Page) => {
  const id = await page.evaluate(() => {
    const { store, executor, app } = (window as any).__openbim;
    const q = store.query();
    const r = executor.execute({ command: 'floor.create', args: { levelId: q.levels()[0].id, typeId: q.all('type').find((x: any) => x.ifcClass === 'IfcSlabType').id, profiles: [{ profile: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]] }] } });
    app.select(r.result.elementIds[0]);
    return r.result.elementIds[0];
  });
  return id as string;
};
const recipe = async (page: Page) => (await floors(page))[0].recipe;
const height = async (page: Page, v: string) => {
  const input = page.getByTestId('num-input');
  await expect(input).toBeVisible();
  await input.fill(v);
  await input.press('Enter');
};

test('경사 화살표: 두 점으로 1/100, 기울기를 여러 방식으로 고치고, 끝을 끈다', async ({ page }) => {
  await slab(page);
  await page.getByTestId('floor-slope-draw').click();
  await click(page, 0, 2000);
  await click(page, 6000, 2000);
  expect((await recipe(page)).slope).toEqual({ a: [0, 2000], b: [6000, 2000], za: 0, zb: -60 });
  const k = page.getByTestId('prop-floor-slope');
  await expect(k).toHaveValue('1/100');
  await expect(page.getByTestId('prop-floor-slope-info')).toContainText('1%');
  for (const [text, zb] of [['1/50', -120], ['2.5%', -150], ['-1/100', 60]] as const) {
    await k.fill(text);
    await k.press('Enter');
    expect((await recipe(page)).slope.zb).toBe(zb);
  }
  // 레벨보다 내려간 바닥도 평면도에서 잘리지 않는다
  await k.fill('1/50');
  await k.press('Enter');
  expect(await page.evaluate(() => (window as any).__openbim.app.sectionBox.box.min.z)).toBeCloseTo(-121, 3);
  await page.getByTestId('floor-z-1').click();
  await height(page, '-30');
  await expect(k).toHaveValue('1/200');
  // 평면도에서 끝을 끌면 자리가 바뀐다
  const [p, q] = [await at(page, 6000, 2000), await at(page, 4000, 3000)];
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2);
  await page.mouse.move(q.x, q.y);
  await page.mouse.up();
  const s = (await recipe(page)).slope;
  expect(Math.hypot(s.b[0] - 4000, s.b[1] - 3000)).toBeLessThan(40);
  expect(s.zb).toBe(-30);
  await page.getByTestId('floor-flat').click();
  expect((await recipe(page)).slope).toBeUndefined();
});

test('높이 점: 찍고 숫자로 내리고, 접는 선을 긋고, 지운다', async ({ page }) => {
  await slab(page);
  await page.getByTestId('floor-points-edit').click();
  await expect(page.locator('.floor-z')).toHaveCount(4);
  await page.getByTestId('floor-point-add').click();
  await click(page, 3000, 2000);
  await height(page, '-30');
  expect((await recipe(page)).points).toEqual([{ at: [3000, 2000], z: -30 }]);
  await click(page, 9000, 2000); // 바닥 밖
  expect((await recipe(page)).points).toHaveLength(1);
  await page.keyboard.press('Escape');
  // 꼭짓점의 높이
  await page.getByTestId('floor-z-2').click();
  await height(page, '20');
  expect((await recipe(page)).points).toHaveLength(2);
  await page.getByTestId('floor-fold-add').click();
  await click(page, 0, 0);
  await click(page, 3000, 2000);
  await page.keyboard.press('Escape');
  expect((await recipe(page)).folds).toHaveLength(1);
  await expect(page.getByTestId('prop-floor-points')).toContainText('접는 선 1개');
  const m = await at(page, 1500, 1000);
  await page.mouse.click(m.x, m.y);
  await page.keyboard.press('Delete');
  expect((await recipe(page)).folds).toBeUndefined();
  await page.keyboard.press('Control+z');
  expect((await recipe(page)).folds).toHaveLength(1);
  // 점을 지우면 그 접는 선도 없어진다
  const g = page.getByTestId('floor-point-0');
  await g.click();
  await expect(page.getByTestId('num-input')).toBeVisible(); // 누른 다음에 열린다
  await page.getByTestId('num-input').press('Escape');
  await expect(page.getByTestId('num-input')).toBeHidden();
  await page.keyboard.press('Delete');
  const r = await recipe(page);
  expect(r.points.some((p: any) => p.z === -30)).toBe(false);
  expect(r.folds).toBeUndefined();
});

test('3D에서 점을 위로 끌면 높이가 오른다. 실행 취소는 한 번', async ({ page }) => {
  await slab(page);
  await page.getByTestId('floor-points-edit').click();
  await page.locator('[data-testid^="browser-view-"]', { hasText: '3D' }).first().click();
  await page.keyboard.press('z');
  await page.keyboard.press('f');
  await page.waitForTimeout(400);
  const b = (await page.getByTestId('floor-point-1').boundingBox())!;
  await page.mouse.move(b.x + 6, b.y + 6);
  await page.mouse.down();
  await page.mouse.move(b.x + 6, b.y - 14);
  await page.mouse.move(b.x + 6, b.y - 24);
  await page.mouse.up();
  const r = await recipe(page);
  expect(r.points).toHaveLength(1);
  expect(r.points[0].z).toBeGreaterThan(50);
  await page.keyboard.press('Control+z');
  expect((await recipe(page)).points).toBeUndefined();
});

test('두께가 변하는 층: 유형에서 하나만 고르고, 다 깎이면 알린다', async ({ page }) => {
  const id = await slab(page);
  await page.getByTestId('floor-edit-type').click();
  await page.getByTestId('wt-variable-0').check();
  await page.getByTestId('wt-variable-1').check();
  await expect(page.getByTestId('wt-variable-0')).not.toBeChecked();
  await page.getByTestId('wt-ok').click();
  await run(page, 'floor.setPoints', { elementId: id, points: [{ at: [3000, 2000], z: -30 }] });
  await expect(page.getByTestId('prop-floor-vary')).toContainText('시멘트몰탈(온수난방)');
  await page.getByTestId('floor-z-0').click();
  await height(page, '-50');
  await expect(page.locator('.toast, [data-testid="toast"]').first()).toContainText('층이 남지 않습니다');
  expect((await recipe(page)).points[0].z).toBe(-30);
});

test('기운 바닥의 단면: 벽 콘크리트와 이어지고 가로지르는 선이 없다', async ({ page }) => {
  const { l2 } = await house(page);
  const { result } = await page.evaluate((l2) => {
    const { store, executor } = (window as any).__openbim;
    return executor.execute({ command: 'floor.create', args: { levelId: l2, typeId: store.query().all('type').find((x: any) => x.ifcClass === 'IfcSlabType').id, profiles: [{ profile: [[-100, -100], [6100, -100], [6100, 4100], [-100, 4100]] }] } });
  }, l2);
  await run(page, 'floor.setPoints', { elementId: result.elementIds[0], points: [{ at: [3000, 1500], z: -60 }, { at: [6100, 4100], z: 50 }] });
  await run(page, 'view.create', { viewType: 'section', name: '단면 A', line: [[-1000, 2000], [7000, 2000]], depth: 3000 });
  await page.getByTestId('browser-view-단면 A').click();
  await page.waitForTimeout(400);
  const inside = await page.evaluate(() => {
    const out: number[][] = [];
    for (const l of (window as any).__openbim.app.sectionBox.outline.children) {
      if (Math.abs(l.material.linewidth - 2.5) > 0.01) continue;
      const a = l.geometry.attributes.instanceStart.data.array;
      // 외벽 콘크리트(-100 ~ 100) 안쪽에 놓인 선: 맨 위와 맨 아래 말고는 없어야 한다
      for (let i = 0; i < a.length; i += 6) {
        const [x, z] = [(a[i] + a[i + 3]) / 2, (a[i + 2] + a[i + 5]) / 2];
        if (Math.abs(x) < 95 && z > 10 && z < 5990) out.push([Math.round(x), Math.round(z)]);
      }
    }
    return out;
  });
  expect(inside).toEqual([]);
});

test('건식벽이 서는 면: 기본은 슬라브 위, 유형에서 끄면 마감 위 (콜리, 2026-12-28)', async ({ page }) => {
  await slab(page);
  const wall = await page.evaluate(() => {
    const { store, executor } = (window as any).__openbim;
    const q = store.query();
    const [levelId, typeId] = [q.levels()[0].id, q.all('type').find((x: any) => x.name.startsWith('칸막이')).id];
    const id = executor.execute({ command: 'wall.create', args: { levelId, typeId, height: 2400, lines: [{ a: [500, 2000], b: [5500, 2000] }] } }).result.elementIds[0];
    const door = store.query().familyTypes(store.query().families().find((f: any) => f.category === 'door').id)[0].id;
    executor.execute({ command: 'opening.place', args: { hostId: id, typeId: door, at: [2000, 2000] } });
    return id;
  });
  /** 3D 메시의 가장 낮은 높이 */
  const low = () => page.evaluate((id) => {
    const g = (window as any).__openbim.app.modelView.meshes.get(id).geometry;
    g.computeBoundingBox();
    return Math.round(g.boundingBox.min.z);
  }, wall);
  expect(await low()).toBe(-120);
  await page.getByTestId('floor-edit-type').click();
  await expect(page.getByTestId('wt-after-2')).toBeChecked();
  await expect(page.getByTestId('wt-after-3')).toBeDisabled(); // 슬라브
  await page.screenshot({ path: 'test-results/after-walls.png' });
  await page.getByTestId('wt-after-2').uncheck();
  await page.getByTestId('wt-ok').click();
  expect(await low()).toBe(0);
  await page.keyboard.press('Control+z');
  expect(await low()).toBe(-120);
  await run(page, 'view.create', { viewType: 'section', name: '단면 A', line: [[4000, -1000], [4000, 5000]], depth: 3000 });
  await page.getByTestId('browser-view-단면 A').click();
  for (const k of 'zf') await page.keyboard.press(k);
  await page.waitForTimeout(600);
  const c = await page.evaluate(() => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const q = v.toScreen(4000, 2000, -60); return [q.x + r.left, q.y + r.top] as const; });
  await page.mouse.move(c[0], c[1]);
  for (let n = 0; n < 8; n++) await page.mouse.wheel(0, -240);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/dry-section.png' });
});
