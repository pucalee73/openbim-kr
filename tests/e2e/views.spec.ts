import { expect, test, type Page } from '@playwright/test';

// 뷰(결정사항 12-21 (5)): 프로젝트 탐색기, 평면도(뷰 범위·돌리기 잠금), 3D 뷰 단면 상자 저장, 도킹 배치

const views = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().views().map((v: any) => v.name));
const activeView = (page: Page) => page.evaluate(() => (window as any).__openbim.app.activeView()?.name);
const clip = (page: Page) =>
  page.evaluate(() => {
    const sb = (window as any).__openbim.app.sectionBox;
    return { on: sb.enabled, plan: sb.planMode, z0: Math.round(sb.box.min.z + (sb.planMode ? 1 : 0)) /* 뷰 깊이 면은 1 mm 아래 */, z1: Math.round(sb.box.max.z) };
  });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('openbim-kr.dock'));
  await page.reload();
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('프로젝트 탐색기: 3D 뷰·레벨 평면도, 평면도 열면 위에서 보고 돌리기 잠금·뷰 범위로 자르기, 레벨 추가하면 평면도', async ({ page }) => {
  expect(await views(page)).toEqual(['3D 뷰', '레벨 1', '정면도', '배면도', '좌측면도', '우측면도']);
  await expect(page.getByTestId('browser-view-3D 뷰')).toHaveClass(/on/);
  expect(await clip(page)).toMatchObject({ on: false });
  // 평면도 열기
  await page.getByTestId('browser-view-레벨 1').click();
  expect(await activeView(page)).toBe('레벨 1');
  await expect(page.getByTestId('browser-view-레벨 1')).toHaveClass(/on/);
  expect(await clip(page)).toEqual({ on: true, plan: true, z0: 0, z1: 1200 });
  expect(await page.evaluate(() => (window as any).__openbim.viewport.lockRotation)).toBe(true);
  expect(await page.evaluate(() => (window as any).__openbim.viewport.view.phi)).toBeGreaterThan(1.5);
  await expect(page.getByTestId('viewcube')).toBeHidden();
  // 뷰 범위: 절단면 1500, 뷰 깊이 −300 (속성창) → 실행 취소 가능
  await expect(page.getByTestId('prop-view-cut')).toHaveValue('1200.00');
  await page.getByTestId('prop-view-cut').fill('1500');
  await page.getByTestId('prop-view-cut').press('Enter');
  await page.getByTestId('prop-view-depth').fill('-300');
  await page.getByTestId('prop-view-depth').press('Enter');
  expect(await clip(page)).toEqual({ on: true, plan: true, z0: -300, z1: 1500 });
  // 절단면을 뷰 깊이 아래로는 안 됨
  await page.getByTestId('prop-view-cut').fill('-500');
  await page.getByTestId('prop-view-cut').press('Enter');
  expect((await clip(page)).z1).toBe(1500);
  await page.keyboard.press('Control+z');
  expect(await clip(page)).toEqual({ on: true, plan: true, z0: 0, z1: 1500 });
  // 평면도에서는 단면 상자 대신 뷰 범위
  await page.keyboard.type('BX');
  await expect(page.getByTestId('toast')).toContainText('뷰 범위');
  // 레벨 추가 → 평면도가 생기고, 평면도에서 작업 레벨을 바꾸면 그 레벨 평면도로
  await page.getByTestId('level-add').click();
  expect(await views(page)).toEqual(['3D 뷰', '레벨 1', '레벨 +3000', '정면도', '배면도', '좌측면도', '우측면도']);
  const l2 = await page.evaluate(() => (window as any).__openbim.store.query().levels()[1].id);
  await page.getByTestId('status-level').selectOption(l2);
  expect(await activeView(page)).toBe('레벨 +3000');
  expect(await clip(page)).toMatchObject({ z0: 3000, z1: 4200 });
  // 3D 뷰로 돌아가면 돌리기 가능, 자르기 없음, 카메라는 그 뷰의 마지막 상태
  await page.getByTestId('browser-view-3D 뷰').click();
  expect(await clip(page)).toMatchObject({ on: false });
  expect(await page.evaluate(() => (window as any).__openbim.viewport.lockRotation)).toBe(false);
  await expect(page.getByTestId('viewcube')).toBeVisible();
});

test('3D 뷰 단면 상자는 뷰에 저장: 다른 뷰에 갔다 와도 그대로, 실행 취소', async ({ page }) => {
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    o.app.run({ command: 'extrusion.create', args: { levelId, profile: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]], height: 3000 } });
    o.app.select(null);
  });
  await page.getByTestId('rb-sectionBox').click();
  const sb = () => page.evaluate(() => (window as any).__openbim.store.query().views()[0].sectionBox);
  expect(await sb()).toBeTruthy();
  await page.getByTestId('browser-view-레벨 1').click();
  await page.getByTestId('browser-view-3D 뷰').click();
  expect(await clip(page)).toMatchObject({ on: true, plan: false });
  await page.keyboard.press('Control+z');
  expect(await sb()).toBeUndefined();
  expect(await clip(page)).toMatchObject({ on: false });
});

test('도킹: 위아래 ↔ 탭, 순서 바꾸기, 경계 끌기, 새로고침해도 기억', async ({ page }) => {
  const dock = page.getByTestId('dock');
  await expect(dock).toHaveClass(/stack/);
  const top = async () => (await page.getByTestId('pane-props').boundingBox())!.y < (await page.getByTestId('pane-browser').boundingBox())!.y;
  expect(await top()).toBe(true);
  // 순서 바꾸기
  await page.getByTestId('pane-head-props').getByTestId('dock-swap').click();
  expect(await top()).toBe(false);
  // 경계 끌기: 위 칸(탐색기)을 작게
  const split = (await page.getByTestId('dock-split').boundingBox())!;
  const before = (await page.getByTestId('pane-browser').boundingBox())!.height;
  await page.mouse.move(split.x + 50, split.y + 2);
  await page.mouse.down();
  await page.mouse.move(split.x + 50, split.y - 120, { steps: 5 });
  await page.mouse.up();
  expect((await page.getByTestId('pane-browser').boundingBox())!.height).toBeLessThan(before - 80);
  // 탭으로
  await page.getByTestId('pane-head-browser').getByTestId('dock-layout').click();
  await expect(dock).toHaveClass(/tabs/);
  await expect(page.getByTestId('pane-props')).toBeHidden();
  await expect(page.getByTestId('pane-browser')).toBeVisible();
  await page.getByTestId('dock-tab-props').click();
  await expect(page.getByTestId('pane-props')).toBeVisible();
  // 탐색기 탭에서 뷰를 열면 속성 탭으로
  await page.getByTestId('dock-tab-browser').click();
  await page.getByTestId('browser-view-레벨 1').click();
  await expect(page.getByTestId('pane-props')).toBeVisible();
  // 새로고침해도 기억 (이 브라우저)
  await page.reload();
  await expect(page.getByTestId('dock')).toHaveClass(/tabs/);
});

test('리본 [3D 뷰]: 어느 뷰에서든 기본 3D 뷰로 간다', async ({ page }) => {
  await page.goto('/');
  const now = () => page.evaluate(() => { const v = (window as any).__openbim.app.activeView(); return [v.viewType, !!v.camera]; });
  await page.getByTestId('browser-view-레벨 1').click();
  expect(await now()).toEqual(['plan', false]);
  // 카메라로 만든 투시 뷰가 아니라 기본 3D 뷰
  await page.evaluate(() => (window as any).__openbim.executor.execute({ command: 'view.create', args: { viewType: '3d', name: '가 투시', camera: { eye: [0, -5000, 1600], target: [0, 0, 1600], lens: 28 } } }));
  await page.getByTestId('rb-view-3d').click();
  expect(await now()).toEqual(['3d', false]);
  await page.screenshot({ path: 'test-results/ribbon-3d.png' });
});

test('왼쪽 창의 폭: 가장자리를 끌면 화면이 따라 바뀌고, 기억하고, 더블클릭하면 처음 폭', async ({ page }) => {
  const w = async (id: string) => Math.round((await page.getByTestId(id).boundingBox())!.width);
  const [dock, view] = [await w('dock'), await w('viewport')];
  const drag = async (to: number) => {
    const b = (await page.getByTestId('dock-edge').boundingBox())!;
    await page.mouse.move(b.x + 3, b.y + 200);
    await page.mouse.down();
    await page.mouse.move(b.x + 3 + (to - (await w('dock'))), b.y + 200, { steps: 5 });
    await page.mouse.up();
  };
  await drag(460);
  expect(await w('dock')).toBe(460);
  expect(await w('viewport')).toBe(view - (460 - dock));
  await expect.poll(() => page.evaluate(() => { const v = (window as any).__openbim.viewport; return Math.round(v.width) === Math.round(v.canvas.getBoundingClientRect().width); })).toBe(true);
  await page.screenshot({ path: 'test-results/dock-wide.png' });
  await drag(50);
  expect(await w('dock')).toBe(220);
  await drag(400);
  await page.reload();
  expect(await w('dock')).toBe(400);
  await page.getByTestId('dock-edge').dblclick();
  expect(await w('dock')).toBe(280);
});
