import { expect, test, type Page } from '@playwright/test';

// 모델 인플레이스의 회전·스윕: 작업면 지정(수직면), 회전축, 경로 → 단면, 다시 고치기, 보이드, IFC

const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const setNum = async (page: Page, id: string, v: string) => {
  const el = page.getByTestId(id);
  await el.fill(v);
  await el.press('Enter');
};
const tab = (page: Page) => page.getByTestId('tab-context');
const volume = (page: Page, v: number) => expect(page.getByTestId('prop-ip-volume')).toHaveText(new RegExp(`${v.toFixed(4)} m³`), { timeout: 60_000 });
const forms = (page: Page) => page.evaluate(() => (window as any).__openbim.app.inPlace.forms);
const view = (page: Page) =>
  page.evaluate(() => {
    const { app, viewport: v } = (window as any).__openbim;
    return { type: app.activeView().viewType, theta: v.view.theta, phi: v.view.phi, idle: !v.anim };
  });
const settled = (page: Page) => expect.poll(async () => (await view(page)).idle).toBe(true);
/** 스케치 작업면 좌표 → 화면 */
const at = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => {
    const { app, viewport } = (window as any).__openbim;
    const r = viewport.canvas.getBoundingClientRect();
    const q = (app.space?.vp ?? viewport).toScreen(x, y, app.sketch?.z ?? 0);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y] as const);
const click = async (page: Page, x: number, y: number) => {
  const p = await at(page, x, y);
  await page.mouse.move(p.x - 3, p.y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
};

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await rb(page, 'inPlace');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('회전: 두 점으로 수직 작업면 → 회전축 → 단면 → 각도 바꾸기 → 단면 다시 고치기', async ({ page }) => {
  test.setTimeout(90_000);
  const before = await view(page);
  await rb(page, 'ip-revolve');
  await expect(page.getByTestId('status-hint')).toContainText('작업면');
  await type(page, '2000,0', '5000,0');
  await expect(tab(page)).toHaveText('수정 | 솔리드 회전 스케치');
  // 좁은 화면에서도 [완료]·[취소]가 화면 안에 있고 페이지는 옆으로 밀리지 않는다
  const cancel = await page.getByTestId('rb-cancel').boundingBox();
  expect(cancel!.x + cancel!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // 작업면을 정면(앞)에서 본다
  await settled(page);
  const facing = await view(page);
  expect(facing.phi).toBeCloseTo(0);
  expect(facing.theta).toBeCloseTo(-Math.PI / 2);
  // 회전축: x = 0, 수직. 마우스로 (면 좌표에서 스냅)
  await click(page, 0, 0);
  await click(page, 0, 2000);
  expect(await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.axis)).toEqual([[0, 0], [0, 2000]]);
  await expect(page.getByTestId('rb-tool-line')).toHaveClass(/on/); // 축 다음엔 바로 선
  // 축을 가로지르는 단면은 거부
  await rb(page, 'tool-rect');
  await type(page, '-100,0', '300,500');
  await rb(page, 'finish');
  await expect(page.getByTestId('toast')).toContainText('회전축을 가로지릅니다');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  // 단면을 마우스로: 500~700 × 0~3000
  await click(page, 500, 0);
  await click(page, 700, 3000);
  await page.screenshot({ path: 'test-results/revolve-sketch.png' });
  expect(await page.evaluate(() => document.scrollingElement!.scrollLeft)).toBe(0);
  await rb(page, 'finish');
  await volume(page, (Math.PI * (0.7 ** 2 - 0.5 ** 2)) * 3);
  // 보던 방향으로 돌아옴
  await settled(page);
  const after = await view(page);
  expect(after.theta).toBeCloseTo(before.theta);
  expect(after.phi).toBeCloseTo(before.phi);
  // 끝 각도 90 → 1/4, 400은 거부
  await expect(page.getByTestId('prop-form-method')).toContainText('회전');
  await setNum(page, 'prop-form-angle1', '90');
  await volume(page, ((Math.PI * (0.7 ** 2 - 0.5 ** 2)) * 3) / 4);
  await setNum(page, 'prop-form-angle1', '400');
  await expect(page.getByTestId('toast')).toContainText('360 이하');
  await page.screenshot({ path: 'test-results/revolve-90.png' });
  // 스케치 편집: 축·각도가 그대로 있고, 바깥 변을 밀 수 있다
  await rb(page, 'ip-editForm');
  await settled(page);
  await expect(page.getByTestId('prop-sk-angle1')).toHaveValue('90.00');
  await click(page, 700, 1500);
  const p = await at(page, 900, 1500);
  await page.mouse.move(p.x, p.y);
  await type(page, '300');
  await rb(page, 'finish');
  await volume(page, (Math.PI * (1 - 0.25) * 3) / 4);
  // 완료 → 체적, 이동 명령, IFC
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-volume')).toContainText(`${((Math.PI * 0.75 * 3) / 4).toFixed(4)} m³`, { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await rb(page, 'ifc');
  await expect(page.getByTestId('ifc-text')).toHaveValue(/IFCREVOLVEDAREASOLID/);
});

test('스윕: ㄱ자 경로 → 단면 → 경로 편집 → 보이드 스윕 → 완료·IFC, 단면 취소하면 경로로', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'ip-sweep');
  await expect(tab(page)).toHaveText('수정 | 솔리드 스윕 — 경로 스케치');
  // 경로 없이 완료는 거부
  await rb(page, 'finish');
  await expect(page.getByTestId('toast')).toContainText('경로가 없습니다');
  await setNum(page, 'prop-sk-planeZ', '2400');
  await rb(page, 'tool-line');
  await type(page, '0,0', '4000,0', '4000,3000');
  await rb(page, 'finish');
  await expect(tab(page)).toHaveText('수정 | 솔리드 스윕 — 단면 스케치');
  // 취소 → 경로가 그대로 남은 경로 스케치로
  await rb(page, 'cancel');
  await expect(tab(page)).toHaveText('수정 | 솔리드 스윕 — 경로 스케치');
  await expect(page.getByTestId('prop-opens')).toContainText('1');
  await rb(page, 'finish');
  await settled(page);
  // 진행 방향(+X)을 바라봄: 단면의 오른쪽 = −Y
  const v = await view(page);
  expect(Math.abs(Math.cos(v.theta))).toBeCloseTo(1);
  await rb(page, 'tool-rect');
  await click(page, -50, 0);
  await click(page, 50, 200);
  await page.screenshot({ path: 'test-results/sweep-profile.png' });
  await rb(page, 'finish');
  await volume(page, 7 * 0.1 * 0.2);
  expect((await forms(page))[0]).toMatchObject({ kind: 'sweep', plane: { z: 2400 }, path: { points: [[0, 0], [4000, 0], [4000, 3000]] } });
  await settled(page);
  await page.screenshot({ path: 'test-results/sweep.png' });
  // 작업면 높이, 경로 편집: 끝 변을 1000 늘림
  await setNum(page, 'prop-form-planeZ', '2500');
  await rb(page, 'ip-editPath');
  await page.evaluate(() => {
    const sk = (window as any).__openbim.app.sketch;
    sk.selection = { set: 'opens', i: 0, vi: 2 };
    sk.applyVertexNumeric('@0,1000');
  });
  await rb(page, 'finish');
  await volume(page, 8 * 0.1 * 0.2);
  // 솔리드 판에서 닫힌 경로의 보이드 스윕 (홈)
  await rb(page, 'ip-solid');
  await setNum(page, 'prop-sk-end', '300');
  await rb(page, 'tool-rect');
  await type(page, '0,5000', '4000,3000');
  await rb(page, 'finish');
  await rb(page, 'ip-sweepVoid');
  await setNum(page, 'prop-sk-planeZ', '300');
  await rb(page, 'tool-line');
  await type(page, '500,5500', '3500,5500', '3500,7500', '500,7500', '500,5500');
  await rb(page, 'finish');
  await rb(page, 'tool-rect');
  await type(page, '-50,-100', '100,100');
  await rb(page, 'finish');
  await volume(page, 0.16 + 3.6 - 10 * 0.1 * 0.1);
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-volume')).toContainText('3.6600 m³', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await rb(page, 'ifc');
  await expect(page.getByTestId('ifc-text')).toHaveValue(/IFCTRIANGULATEDFACESET/, { timeout: 20_000 });
  await expect(page.getByTestId('ifc-text')).toHaveValue(/IFCQUANTITYVOLUME\('Volume',\$,\$,3\.66/);
});

test('만들 수 없는 스윕은 알리고 [모델 완료]를 막는다', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'ip-sweep');
  await type(page, '0,0', '1000,0', '1000,30', '0,30');
  await rb(page, 'finish');
  await rb(page, 'tool-rect');
  await type(page, '-50,0', '100,100');
  await rb(page, 'finish');
  await expect(page.getByTestId('prop-form-bad')).toBeVisible({ timeout: 60_000 });
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('toast')).toContainText('만들 수 없습니다');
  await expect(tab(page)).toBeVisible();
});

test('평면도에서 회전: 3D로 옮겨 그리고 평면도로 돌아옴 · 레벨 면 · 작업면 다시 지정 · 회전체 이동과 박스 선택', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await rb(page, 'ip-revolve');
  await type(page, '0,0', '0,3000'); // 옆에서 보는 면 (Y 방향)
  await expect.poll(async () => (await view(page)).type).toBe('3d');
  // 아직 안 그렸으면 작업면을 다시 지정할 수 있고, 평면도로 돌아가서 고른다
  await rb(page, 'sk-plane');
  await expect.poll(async () => (await view(page)).type).toBe('plan');
  await type(page, '1000,1000', '1000,4000');
  await settled(page);
  await type(page, '0,0', '0,1000');
  await expect(page.getByTestId('rb-sk-plane')).toBeDisabled();
  // 반원 → 구
  await rb(page, 'tool-arc');
  await type(page, '0,0', '0,1000');
  const p = await at(page, 400, 500);
  await page.mouse.move(p.x, p.y);
  await type(page, '500');
  await rb(page, 'tool-line');
  await type(page, '0,0', '0,1000');
  await page.keyboard.press('Escape');
  await rb(page, 'finish');
  await volume(page, (4 / 3) * Math.PI * 0.125);
  expect((await view(page)).type).toBe('plan');
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-volume')).toContainText('0.5236 m³', { timeout: 20_000 });
  // 3D에서 박스(크로싱) 선택 → 이동
  await page.getByTestId('browser-view-3D 뷰').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('rb-fit').click();
  const c = await page.getByTestId('viewport').boundingBox();
  await page.mouse.move(c!.x + c!.width / 2 + 300, c!.y + c!.height / 2 + 250);
  await page.mouse.down();
  await page.mouse.move(c!.x + c!.width / 2, c!.y + c!.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => (window as any).__openbim.app.selection.length)).toBe(1);
  await rb(page, 'op-move');
  await type(page, '0,0', '@500,0');
  const el = await page.evaluate(() => (window as any).__openbim.store.query().all('element')[0].recipe.forms[0]);
  expect(el.plane).toEqual({ line: [[1500, 1000], [1500, 4000]] });
});

test('레벨 면에서 회전(누운 원기둥): Enter로 수평 작업면', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'ip-revolve');
  await page.keyboard.press('Enter');
  await expect(tab(page)).toHaveText('수정 | 솔리드 회전 스케치');
  await type(page, '0,0', '3000,0');
  await rb(page, 'tool-rect');
  await type(page, '0,0', '3000,500');
  await rb(page, 'finish');
  await volume(page, Math.PI * 0.25 * 3);
});
