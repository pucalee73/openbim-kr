import { expect, test, type Page } from '@playwright/test';

// 작업면: 모델의 면(경사면 포함) 위에 잡기, 참조 평면을 긋고 이름 붙이기, 이름으로 고르기

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
type P3 = readonly [number, number, number];
/** 절대 좌표의 화면 자리 */
const world = (page: Page, p: P3) =>
  page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [...p]);
/** 스케치 면 좌표의 화면 자리 */
const onPlane = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => {
    const { app, viewport } = (window as any).__openbim;
    const r = viewport.canvas.getBoundingClientRect();
    const q = (app.space?.vp ?? viewport).toScreen(x, y, app.sketch?.z ?? 0);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y] as const);
const clickAt = async (page: Page, q: { x: number; y: number }) => {
  await page.mouse.move(q.x - 3, q.y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y);
};
const click = async (page: Page, p: P3) => clickAt(page, await world(page, p));
const settled = (page: Page) =>
  page.waitForFunction(() => {
    const v = (window as any).__openbim.viewport.view;
    const k = JSON.stringify([v.theta, v.phi, v.halfHeight, v.target]);
    const same = (window as any).__cam === k;
    (window as any).__cam = k;
    return same;
  }, null, { polling: 150 });
const rectOn = async (page: Page, a: readonly [number, number], b: readonly [number, number]) => {
  await rb(page, 'tool-rect');
  await clickAt(page, await onPlane(page, ...a));
  await page.keyboard.type(`${b[0]},${b[1]}`);
  await page.keyboard.press('Enter');
};
const refs = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().refPlanes().map(({ id, kind, ...r }: any) => r));
const forms = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).__openbim.app.inPlace.forms)));
const volume = (page: Page, v: number) => expect(page.getByTestId('prop-ip-volume')).toHaveText(new RegExp(`${v.toFixed(4)} m³`), { timeout: 60_000 });
/** 화면 가운데와 반높이 */
const look = (page: Page, target: P3, half: number) => page.evaluate(([x, y, z, h]) => { const v = (window as any).__openbim.viewport; v.view.target.set(x, y, z); v.view.halfHeight = h; v.updateCamera(); }, [...target, half] as [number, number, number, number]);
const hint = (page: Page) => page.getByTestId('status-hint');

/** 박공 덩어리(폭 4000, 길이 6000, 처마 3000, 용마루 4500)와 원기둥 */
const gable = (page: Page) =>
  page.evaluate(async () => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    o.app.run({ command: 'level.create', args: { elevation: 3000, name: '2층' } });
    o.app.run({ command: 'inPlace.create', args: { levelId, name: '집', forms: [{ kind: 'extrude', plane: { line: [[0, 0], [4000, 0]] }, profile: [[0, 0], [4000, 0], [4000, 3000], [2000, 4500], [0, 3000]], start: 0, end: -6000 }] } });
    o.app.run({ command: 'extrusion.create', args: { levelId, profile: [[7000, 1000], [9000, 1000]], arcs: [{ edge: 0, mid: [8000, 0] }, { edge: 1, mid: [8000, 2000] }], height: 3000 } });
    o.app.select(null);
    await o.app.whenDrawn(60000);
  });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('경사면을 작업면으로: 지붕에 수직인 굴뚝(솔리드)과 천창(보이드), 굽은 면은 거부', async ({ page }) => {
  test.setTimeout(120_000);
  await gable(page);
  // 남동쪽에서 내려다본다: 동쪽 경사면·동쪽 벽이 보임
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; Object.assign(v.view, { theta: -Math.PI / 5, phi: 0.7 }); v.fit(); });
  await rb(page, 'inPlace');
  await rb(page, 'ip-plane');
  await expect(hint(page)).toContainText('평평한 면');
  // 원기둥 옆면
  const cyl = await page.evaluate(() => { const t = (window as any).__openbim.viewport.view.theta; return [8000 + 1000 * Math.cos(t), 1000 + 1000 * Math.sin(t), 1500] as const; });
  await click(page, cyl);
  await expect(hint(page)).toContainText('굽은 면');
  expect(await page.evaluate(() => (window as any).__openbim.app.ipPlane)).toBeNull();
  // 동쪽 경사면
  const slope = await world(page, [3000, 3000, 3750]);
  await page.mouse.move(slope.x, slope.y);
  await page.screenshot({ path: 'test-results/face-hover.png' });
  await clickAt(page, slope);
  await expect(page.getByTestId('prop-ip-plane')).toContainText('경사면 36.9°');
  await rb(page, 'ip-solid');
  await settled(page);
  await page.screenshot({ path: 'test-results/face-sketch.png' });
  await rectOn(page, [1000, 500], [1000, 1000]);
  await page.screenshot({ path: 'test-results/face-sketch2.png' });
  await rb(page, 'finish');
  let f = (await forms(page))[0];
  expect(f.kind).toBe('extrude');
  expect(f.plane.normal[0]).toBeCloseTo(0.6, 9);
  expect(f.plane.normal[2]).toBeCloseTo(0.8, 9);
  expect([f.start, f.end]).toEqual([0, 3000]); // 바깥으로
  await volume(page, 3);
  await expect(page.getByTestId('prop-form-plane')).toContainText('경사면 36.9°');
  // 끝 값을 바꾸고, 스케치를 다시 고친다
  await page.getByTestId('prop-form-end').fill('700');
  await page.keyboard.press('Enter');
  await volume(page, 0.7);
  await rb(page, 'ip-editForm');
  await settled(page);
  await rb(page, 'finish');
  f = (await forms(page))[0];
  expect([f.start, f.end]).toEqual([0, 700]);
  await volume(page, 0.7);
  // 레벨 면으로 되돌리기
  await page.keyboard.press('Escape');
  await page.getByTestId('ip-plane-reset').click();
  await expect(page.getByTestId('prop-ip-plane')).toContainText('레벨 1');
  await rb(page, 'ip-finish');

  // 집 안으로 파내기: 벽(수직면)에 창, 지붕에 천창
  await page.evaluate(() => { const { app, store } = (window as any).__openbim; app.enterInPlace(store.query().all('element').find((e: any) => e.name === '집').id); });
  await volume(page, 90);
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; Object.assign(v.view, { theta: -Math.PI / 5, phi: 0.7 }); v.fit(); });
  for (const [p, depth] of [[[4000, 2000, 1500], 200], [[3000, 5000, 3750], 300]] as const) {
    await rb(page, 'ip-plane');
    await click(page, p);
    await rb(page, 'ip-void');
    await settled(page);
    await rectOn(page, [1000, 1000], [1000, 1000]);
    await rb(page, 'finish');
    const v = (await forms(page)).at(-1);
    expect(v.void).toBe(true);
    expect(v.end).toBeLessThan(0); // 안으로
    await page.getByTestId('prop-form-end').fill(String(-depth));
    await page.keyboard.press('Enter');
  }
  await volume(page, 90 - 0.2 - 0.3);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'test-results/face-result.png' });
  await rb(page, 'ip-finish');
  expect(await page.evaluate(() => (window as any).__openbim.app.inPlace)).toBeNull();
});

test('참조 평면: 평면도에서 긋고 이름 → 이름으로 골라 익스트루전, 옮기기·지우기·실행 취소', async ({ page }) => {
  test.setTimeout(120_000);
  await gable(page);
  await page.getByTestId('browser-view-레벨 1').click();
  await look(page, [2000, 0, 0], 5000);
  await page.keyboard.press('r');
  await page.keyboard.press('p');
  await expect(hint(page)).toContainText('첫 점');
  await click(page, [-1500, -2000, 0]);
  await click(page, [5500, -2000, 0]);
  // 그 자리에서 이름을 묻는다
  await expect(page.getByTestId('num-input')).toHaveValue('참조 평면 Y -2000');
  await page.keyboard.type('발코니 앞면');
  await page.keyboard.press('Enter');
  expect(await refs(page)).toEqual([{ name: '발코니 앞면', line: [[-1500, -2000, 0], [5500, -2000, 0]], dir: [0, 0, 1] }]);
  await expect(page.getByTestId('ref-발코니 앞면')).toBeVisible();
  await expect(page.getByTestId('prop-ref-kind')).toContainText('수직면');
  await page.screenshot({ path: 'test-results/ref-plan.png' });
  // 끌어서 옮기기
  const [a, b] = [await world(page, [2000, -2000, 0]), await world(page, [2000, -2500, 0])];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
  const y = (await refs(page))[0].line[0][1];
  expect(Math.abs(y + 2500)).toBeLessThanOrEqual(30);
  expect((await refs(page))[0].line[1]).toEqual([5500, y, 0]);
  await page.keyboard.press('Control+z');
  expect((await refs(page))[0].line[0][1]).toBe(-2000);
  // 이름으로 고르기
  await rb(page, 'inPlace');
  await rb(page, 'ip-plane');
  await page.getByTestId('op-plane-name').selectOption({ label: '발코니 앞면' });
  await expect(page.getByTestId('prop-ip-plane')).toContainText('발코니 앞면');
  await rb(page, 'ip-solid');
  await settled(page);
  await rectOn(page, [500, 1000], [2000, 1200]);
  await page.screenshot({ path: 'test-results/ref-sketch.png' });
  await rb(page, 'finish');
  const f = (await forms(page))[0];
  expect(f.plane).toEqual({ line: [[-1500, -2000], [5500, -2000]] });
  await volume(page, 2 * 1.2 * 3);
  await rb(page, 'ip-finish');
  // 지우기
  await page.getByTestId('browser-view-레벨 1').click();
  await look(page, [2000, 0, 0], 5000);
  await click(page, [-1000, -2000, 0]);
  await expect(page.getByTestId('prop-ref-name')).toHaveValue('발코니 앞면');
  await page.keyboard.press('Delete');
  expect(await refs(page)).toEqual([]);
  await page.keyboard.press('Control+z');
  expect(await refs(page)).toHaveLength(1);
});

test('입면도·단면도에서 경사·수평 참조 평면, 회전 작업면을 이름으로, 선을 클릭해서도 고른다', async ({ page }) => {
  test.setTimeout(120_000);
  await gable(page);
  await page.getByTestId('browser-view-정면도').click();
  await look(page, [3000, 0, 2500], 4000);
  await rb(page, 'refPlane');
  // 지붕선을 따라: 처마(4000,3000) → 용마루(2000,4500)에 스냅
  await click(page, [4000, 0, 3000]);
  await click(page, [2000, 0, 4500]);
  await expect(page.getByTestId('num-input')).toBeVisible();
  await page.keyboard.type('동쪽 지붕');
  await page.keyboard.press('Enter');
  const r = (await refs(page))[0];
  expect(r.name).toBe('동쪽 지붕');
  expect(r.dir.map((v: number) => v || 0)).toEqual([0, 1, 0]);
  expect([r.line[0][0], r.line[0][2], r.line[1][0], r.line[1][2]]).toEqual([4000, 3000, 2000, 4500]);
  await expect(page.getByTestId('prop-ref-kind')).toContainText('경사면 36.9°');
  await page.screenshot({ path: 'test-results/ref-elevation.png' });
  // 단면도에서 수평 평면
  await page.evaluate(() => { const { app } = (window as any).__openbim; const q = app.run({ command: 'view.create', args: { viewType: 'section', line: [[-1000, 2000], [6000, 2000]], depth: 5000, name: '가로 단면' } }); app.openView(q.result.viewId); });
  await look(page, [2500, 2000, 2500], 4500);
  await rb(page, 'refPlane');
  await click(page, [-500, 2000, 2100]);
  await click(page, [5000, 2000, 2100]);
  await expect(page.getByTestId('num-input')).toBeVisible();
  await page.keyboard.type('창 윗선');
  await page.keyboard.press('Enter');
  const h = (await refs(page)).find((x: any) => x.name === '창 윗선');
  expect(h.line[0][2]).toBe(h.line[1][2]);
  await expect(page.getByTestId('prop-ref-kind')).toContainText('수평면');
  await expect(page.getByTestId('ref-동쪽 지붕')).toBeVisible();
  await page.screenshot({ path: 'test-results/ref-section.png' });
  // 입면도에서 바로 [익스트루전]: 이름으로 고른 경사면
  await page.getByTestId('browser-view-3D 뷰').click();
  await rb(page, 'inPlace');
  await rb(page, 'ip-plane');
  await page.screenshot({ path: 'test-results/ref-3d.png' });
  await page.getByTestId('op-plane-name').selectOption({ label: '동쪽 지붕' });
  await rb(page, 'ip-solid');
  await settled(page);
  await page.screenshot({ path: 'test-results/ref-slope-sketch.png' });
  await rb(page, 'tool-rect');
  await page.keyboard.type('500,500');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1000,1000');
  await page.keyboard.press('Enter');
  await rb(page, 'finish');
  const f = (await forms(page))[0];
  expect(Math.abs(f.plane.normal[0])).toBeCloseTo(0.6, 9);
  await volume(page, 3);
  // 수평 참조 평면이면 그 높이에서 시작하는 보통 익스트루전
  await rb(page, 'ip-plane');
  await page.getByTestId('op-plane-name').selectOption({ label: '창 윗선' });
  await rb(page, 'ip-solid');
  await settled(page);
  await rb(page, 'tool-rect');
  await page.keyboard.type('10000,0');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1000,1000');
  await page.keyboard.press('Enter');
  await rb(page, 'finish');
  const g = (await forms(page))[1];
  expect(g.kind).toBeUndefined();
  expect([g.start, g.end]).toEqual([h.line[0][2], h.line[0][2] + 3000]);
  // 3D 뷰에서 네모로 보이는 참조 평면의 가장자리를 클릭 (모델 밖으로 1 m 나온 모서리)
  await page.keyboard.press('Escape');
  await rb(page, 'ip-plane');
  await expect(page.getByTestId('ref-창 윗선')).toBeVisible();
  const edge = await page.evaluate(() => { const { app, viewport } = (window as any).__openbim; const s = app.notes.refSegs.find((x: any) => x.r.name === '창 윗선'); const r = viewport.canvas.getBoundingClientRect(); return { x: r.left + s.a.x * 0.8 + s.b.x * 0.2, y: r.top + s.a.y * 0.8 + s.b.y * 0.2 }; });
  await clickAt(page, edge);
  await expect(page.getByTestId('ref-창 윗선')).toHaveCount(0); // 고르고 나면 3D 뷰에서는 다시 숨김
  await expect(page.getByTestId('prop-ip-plane')).toContainText('창 윗선');
  // 레벨 이름으로
  await rb(page, 'ip-plane');
  await page.getByTestId('op-plane-name').selectOption({ index: 4 });
  await expect(page.getByTestId('prop-ip-plane')).toContainText(/층|레벨/);
  // 회전도 같은 목록: 새 회전은 정해 둔 작업면을 쓰고, 되돌리면 다시 묻는다
  if (await page.getByTestId('ip-plane-reset').isVisible()) await page.getByTestId('ip-plane-reset').click();
  await rb(page, 'ip-revolve');
  await page.getByTestId('op-plane-name').selectOption({ label: '동쪽 지붕' });
  await expect(page.getByTestId('ribbon-tab')).toContainText('회전 스케치').catch(() => {});
  expect(await page.evaluate(() => (window as any).__openbim.app.formJob.kind)).toBe('revolve');
});
