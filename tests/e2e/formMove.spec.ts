import { expect, test, type Page } from '@playwright/test';

// 모델 인플레이스 편집 중 형상 하나의 이동·복사

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const look = (page: Page, theta: number, phi: number) =>
  page.evaluate(([th, ph]) => {
    const v = (window as any).__openbim.viewport;
    v.stopAnimation();
    v.view.theta = th;
    v.view.phi = ph;
    v.updateCamera();
    v.fit();
  }, [theta, phi] as const);
const click = async (page: Page, x: number, y: number, z: number) => {
  const p = await page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
  await page.mouse.move(p.x - 2, p.y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
};
const forms = (page: Page) => page.evaluate(() => (window as any).__openbim.app.inPlace.forms);
const selected = (page: Page) => page.evaluate(() => (window as any).__openbim.app.inPlace.selected);
const volume = (page: Page, v: number) => expect(page.getByTestId('prop-ip-volume')).toHaveText(new RegExp(`${v.toFixed(4)} m³`), { timeout: 60_000 });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  // 판 4000×1000×200 + 관통 보이드 200×200, 왼쪽
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const box = (x: number, y: number, w: number, d: number) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
    const r = o.app.run({
      command: 'inPlace.create',
      args: { levelId: o.store.query().levels()[0].id, forms: [{ profile: box(0, 0, 4000, 1000), start: 0, end: 200 }, { void: true, profile: box(400, 400, 200, 200), start: -100, end: 300 }] },
    });
    o.app.enterInPlace(r.result.elementId);
  });
  await look(page, -Math.PI / 4, 0.6);
  await volume(page, 0.8 - 0.008);
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('보이드 하나를 다중 복사 → 이동 → 실행 취소 → 모델 완료', async ({ page }) => {
  test.setTimeout(90_000);
  await expect(page.getByTestId('rb-ip-op-copy')).toBeDisabled();
  await click(page, 500, 500, 300); // 보이드
  const [solid, hole] = await forms(page);
  expect(await selected(page)).toBe(hole.id);
  await rb(page, 'ip-op-copy');
  await page.getByTestId('opt-multiple').check();
  await type(page, '0,0', '@1000,0');
  await page.screenshot({ path: 'test-results/form-copy.png' });
  await type(page, '@2000,0', '@3000,0');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect(await forms(page)).toHaveLength(5);
  await volume(page, 0.8 - 4 * 0.008);
  const all = await forms(page);
  expect(all.map((f: any) => f.profile.outer[0][0])).toEqual([0, 400, 1400, 2400, 3400]);
  expect(all.every((f: any) => f.id === solid.id || f.void)).toBe(true);
  expect(new Set(all.map((f: any) => f.id)).size).toBe(5);
  // 원본을 판 밖으로 옮기면 그 구멍은 사라진다. 꼭짓점 스냅
  await page.keyboard.type('MV');
  await click(page, 400, 400, 300);
  await click(page, 4000, 1000, 200);
  expect((await forms(page))[1].profile.outer[0]).toEqual([4000, 1000]);
  expect((await forms(page))[1].id).toBe(hole.id);
  await volume(page, 0.8 - 3 * 0.008);
  await page.keyboard.press('Control+z');
  await volume(page, 0.8 - 4 * 0.008);
  // 옮기는 중에 실행 취소·삭제를 해도 도구가 남지 않는다
  await rb(page, 'ip-op-move');
  await type(page, '0,0');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('rb-ip-op-move')).not.toHaveClass(/ on/);
  expect(await forms(page)).toHaveLength(4);
  await page.keyboard.press('Control+y');
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-volume')).toContainText('0.7680 m³', { timeout: 20_000 });
  expect(await page.evaluate(() => (window as any).__openbim.store.query().all('element').length)).toBe(1);
});

test('정면에서 스윕을 위로 복사, 솔리드를 위로 이동', async ({ page }) => {
  test.setTimeout(90_000);
  await page.evaluate(() => {
    const ip = (window as any).__openbim.app.inPlace;
    ip.addForms([{ kind: 'sweep3d', path: { points: [[0, 0, 1000], [2000, 0, 1000], [4000, 0, 2000]] }, profile: { outer: [[-20, -20], [20, -20], [20, 20], [-20, 20]] } }]);
    (window as any).__openbim.app.refresh();
  });
  const rail = (0.0016 * (2000 + Math.hypot(2000, 1000))) / 1000;
  await volume(page, 0.792 + rail);
  await look(page, -Math.PI / 2, 0);
  await rb(page, 'ip-op-copy');
  await expect(page.getByTestId('status-hint')).toContainText('화면 기준');
  await type(page, '0,0', '@0,-400');
  await volume(page, 0.792 + 2 * rail);
  const f = await forms(page);
  expect(f[3].path.points).toEqual([[0, 0, 600], [2000, 0, 600], [4000, 0, 1600]]);
  expect(await selected(page)).toBe(f[3].id);
  await click(page, 2000, 0, 100); // 판
  await rb(page, 'ip-op-move');
  await type(page, '0,0', '@0,50');
  expect((await forms(page))[0]).toMatchObject({ start: 50, end: 250 });
  // 옮기는 중 [모델 완료]
  await rb(page, 'ip-op-move');
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-volume')).toContainText('m³', { timeout: 20_000 });
});
