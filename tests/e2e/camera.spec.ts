import { expect, test, type Page } from '@playwright/test';

// 투시 뷰: 평면도에서 카메라 놓기, 둘러보기와 걷기, 시점 저장, 렌즈, 수직선 세우기, 평면도의 손잡이

const views = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().views().filter((v: any) => v.camera));
const eye = (page: Page) => page.evaluate(() => (window as any).__openbim.viewport.eyeTarget());
/** 모델 좌표 → 브라우저 화면 */
const at = (page: Page, p: number[]) => page.evaluate((p) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen(...p); return { x: r.left + s.x, y: r.top + s.y }; }, p);
const click = async (page: Page, p: number[]) => { const s = await at(page, p); await page.mouse.move(s.x - 3, s.y); await page.mouse.move(s.x, s.y); await page.mouse.click(s.x, s.y); };
const box = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => { const { app, store } = (window as any).__openbim; return app.run({ command: 'extrusion.create', args: { levelId: store.query().levels()[0].id, profile: [[x, y], [x! + 1000, y], [x! + 1000, y! + 1000], [x, y! + 1000]], height: 3000 } }).result.elementId; }, [x, y]);
const near = (a: number[], b: number[], tol = 2) => a.forEach((v, i) => expect(Math.abs(v - b[i]!), `${a} ≈ ${b}`).toBeLessThanOrEqual(tol));

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await box(page, 0, 0);
  await page.evaluate(() => (window as any).__openbim.app.setSelection([]));
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

/** 평면도에서 카메라 하나: (500, -5000)에서 (500, 0)을 본다 */
const place = async (page: Page) => {
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.target.set(500, -2000, 0); v.view.halfHeight = 6000; v.updateCamera(); });
  await page.getByTestId('rb-view-camera').click();
  await click(page, [500, -5000, 0]);
  await click(page, [500, -1000, 0]);
};

test('카메라 놓기 → 투시 뷰가 열리고, 클릭으로 요소를 고른다. 실행 취소', async ({ page }) => {
  await place(page);
  const [v] = await views(page);
  expect(v.name).toBe('투시 - 레벨 1');
  near([...v.camera.eye, ...v.camera.target], [500, -5000, 1600, 500, -1000, 1600], 60);
  await expect(page.getByTestId('browser-view-투시 - 레벨 1')).toHaveClass(/on/);
  await expect(page.getByTestId('camera-bar')).not.toHaveClass(/show/);
  expect(await page.evaluate(() => (window as any).__openbim.viewport.isPerspective)).toBe(true);
  // 먼 모서리가 가까운 모서리보다 작게 보인다
  const [a, b, c, d] = [await at(page, [0, 0, 0]), await at(page, [0, 0, 3000]), await at(page, [0, 1000, 0]), await at(page, [0, 1000, 3000])];
  expect(a.y - b.y).toBeGreaterThan((c.y - d.y) * 1.1);
  await click(page, [500, 0, 1000]);
  expect(await page.evaluate(() => (window as any).__openbim.app.selection.length)).toBe(1);
  await page.keyboard.press('Escape');
  // 다른 뷰는 평행 투영 그대로
  await page.getByTestId('browser-view-3D 뷰').click();
  expect(await page.evaluate(() => (window as any).__openbim.viewport.isPerspective)).toBe(false);
  await page.evaluate(() => (window as any).__openbim.app.undo());
  expect(await views(page)).toHaveLength(0);
});

test('둘러보기: 휠·돌기·고개·걷기. 저장한 시점은 [이 시점 저장]을 눌러야 바뀐다', async ({ page }) => {
  await place(page);
  const saved = (await views(page))[0].camera;
  const c = await at(page, saved.target);
  await page.mouse.move(c.x, c.y);
  // 휠: 렌즈는 그대로, 앞으로. 볼 곳을 지나서도 계속 간다
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -200);
  const near1 = await eye(page);
  expect(near1.eye[1]).toBeGreaterThan(saved.target[1]);
  expect(near1.target[1]).toBeGreaterThan(near1.eye[1] + 1000);
  await expect(page.getByTestId('camera-bar')).toHaveClass(/show/);
  await page.getByTestId('camera-back').click();
  near((await eye(page)).eye, saved.eye);
  await expect(page.getByTestId('camera-bar')).not.toHaveClass(/show/);
  // Ctrl+휠 드래그: 눈은 제자리, 오른쪽으로 끌면 오른쪽(+X)을 본다
  await page.mouse.move(c.x, c.y);
  await page.keyboard.down('Control');
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(c.x + 100, c.y, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  await page.keyboard.up('Control');
  const turned = await eye(page);
  near(turned.eye, saved.eye);
  expect(turned.target[0]).toBeGreaterThan(saved.target[0] + 500);
  await page.getByTestId('camera-back').click();
  // 걷기: 앞으로, 옆으로, 왼쪽으로 돌기
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(400);
  await page.keyboard.up('ArrowUp');
  const walked = await eye(page);
  expect(walked.eye[1]).toBeGreaterThan(saved.eye[1] + 300);
  near([walked.eye[0], walked.eye[2]], [saved.eye[0], saved.eye[2]]);
  await page.waitForTimeout(150);
  near((await eye(page)).eye, walked.eye); // 떼면 멈춘다
  await page.keyboard.press('Shift+ArrowRight');
  expect((await eye(page)).eye[0]).toBeGreaterThan(walked.eye[0] + 50);
  await page.keyboard.press('ArrowLeft');
  const left = await eye(page);
  expect(left.target[0]).toBeLessThan(left.eye[0]);
  // 저장하지 않고 나갔다 오면 저장한 시점
  await page.getByTestId('browser-view-3D 뷰').click();
  await page.getByTestId('browser-view-투시 - 레벨 1').click();
  near((await eye(page)).eye, saved.eye);
  await page.keyboard.press('PageUp');
  const up = await eye(page);
  await page.getByTestId('camera-save').click();
  await expect(page.getByTestId('camera-bar')).not.toHaveClass(/show/);
  near((await views(page))[0].camera.eye, up.eye);
  await page.evaluate(() => (window as any).__openbim.app.undo());
  near((await eye(page)).eye, saved.eye);
});

test('속성창: 렌즈를 바꿔도 눈은 제자리(둘러보던 중에도), 눈높이, 수직선 세우기', async ({ page }) => {
  await place(page);
  await page.keyboard.press('ArrowUp');
  const before = await eye(page);
  await page.getByTestId('prop-lens-50').click();
  near([...(await eye(page)).eye, ...(await eye(page)).target], [...before.eye, ...before.target]);
  await expect(page.getByTestId('prop-camera-fov')).toContainText('40°');
  await page.getByTestId('prop-camera-lens').fill('500');
  await page.getByTestId('prop-camera-lens').press('Enter');
  await expect(page.getByTestId('toast')).toContainText('10~200');
  await page.getByTestId('prop-lens-24').click();
  await page.getByTestId('prop-camera-target').fill('4000');
  await page.getByTestId('prop-camera-target').press('Enter');
  expect((await views(page))[0].camera.target[2]).toBe(4000);
  // 올려다보면 세로 모서리가 기울고, 수직선 세우기를 켜면 곧게 선다. 볼 곳은 화면 가운데 그대로
  const lean = async () => (await at(page, [0, 0, 0])).x - (await at(page, [0, 0, 3000])).x;
  expect(Math.abs(await lean())).toBeGreaterThan(8);
  const mid = await at(page, (await eye(page)).target);
  await page.getByTestId('prop-camera-upright').check();
  expect(Math.abs(await lean())).toBeLessThan(0.01);
  const mid2 = await at(page, (await eye(page)).target);
  near([mid2.x, mid2.y], [mid.x, mid.y], 0.5);
  // 그 상태에서도 클릭한 자리가 맞다
  await click(page, [500, 0, 2500]);
  expect(await page.evaluate(() => (window as any).__openbim.app.selection.length)).toBe(1);
});

test('평면도: 카메라를 골라 볼 곳과 설 자리를 끌고, 더블클릭해 연다. 위층 평면도에는 안 보인다. 3D 화면을 투시로', async ({ page }) => {
  await place(page);
  await page.evaluate(() => (window as any).__openbim.app.run({ command: 'level.create', args: { elevation: 3300, name: '레벨 2' } }));
  await page.getByTestId('browser-view-레벨 1').click();
  const saved = (await views(page))[0].camera;
  const mark = page.getByTestId('camera-투시 - 레벨 1');
  await expect(mark).toBeVisible();
  await click(page, [saved.eye[0], saved.eye[1], 0]);
  await expect(mark).toHaveClass(/on/);
  await expect(page.getByTestId('prop-camera-lens')).toBeVisible();
  await page.screenshot({ path: 'test-results/camera-plan.png' });
  const drag = async (from: number[], to: number[]) => { const [a, b] = [await at(page, from), await at(page, to)]; await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.up(); };
  await drag([saved.target[0], saved.target[1], 0], [saved.target[0] + 1500, saved.target[1], 0]);
  let c = (await views(page))[0].camera;
  near(c.eye, saved.eye);
  near(c.target, [saved.target[0] + 1500, saved.target[1], 1600], 40);
  await drag([c.eye[0], c.eye[1], 0], [c.eye[0], c.eye[1] + 1000, 0]);
  const c2 = (await views(page))[0].camera;
  near(c2.target, c.target);
  expect(c2.eye[1]).toBeGreaterThan(c.eye[1] + 900);
  await page.waitForTimeout(400);
  const e = await at(page, [c2.eye[0], c2.eye[1], 0]);
  const g = await at(page, [c2.target[0], c2.target[1], 0]);
  const L = Math.hypot(g.x - e.x, g.y - e.y);
  await page.keyboard.press('Escape');
  await page.mouse.dblclick(e.x + ((g.x - e.x) / L) * 9, e.y + ((g.y - e.y) / L) * 9);
  await expect(page.getByTestId('browser-view-투시 - 레벨 1')).toHaveClass(/on/);
  await page.getByTestId('browser-view-레벨 2').click();
  await expect(mark).toHaveCount(0);
  // 3D 화면을 그대로 투시로: 볼 곳의 자리와 크기가 같다
  await page.getByTestId('browser-view-3D 뷰').click();
  await page.evaluate(() => (window as any).__openbim.viewport.fit());
  const half = await page.evaluate(() => { const { target, halfHeight } = (window as any).__openbim.viewport.view; return [...target.toArray(), halfHeight]; });
  await page.getByTestId('prop-camera-make').click();
  expect(await views(page)).toHaveLength(2);
  near(await page.evaluate(() => { const { target, halfHeight } = (window as any).__openbim.viewport.view; return [...target.toArray(), halfHeight]; }), half);
});
