import { expect, test, type Page } from '@playwright/test';

// 모델 인플레이스: 절단·절단 해제의 순서와 안내, 드래그 선택, 스윕의 단계 안내와 끝 단면
const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const ip = <T>(page: Page, f: (ip: any, app: any) => T) => page.evaluate(`(${f.toString()})(window.__openbim.app.inPlace, window.__openbim.app)`) as Promise<T>;
const add = (page: Page, forms: object[]) =>
  page.evaluate((forms) => {
    const { app } = (window as any).__openbim;
    app.inPlace.addForms(forms);
    app.inPlace.select(null);
    app.refresh();
    app.viewport.fit();
  }, forms);
const xy = (page: Page, p: number[]) =>
  page.evaluate((p) => {
    const { viewport: v } = (window as any).__openbim;
    const [s, r] = [v.toScreen(...p), v.canvas.getBoundingClientRect()];
    return { x: s.x + r.left, y: s.y + r.top };
  }, p);
const click = async (page: Page, p: number[], modifiers: ('Control' | 'Shift')[] = []) => {
  const at = await xy(page, p);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(at.x, at.y);
  for (const m of modifiers) await page.keyboard.up(m);
};
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const box = (x: number, y: number, w: number, d: number) => ({ outer: [[x, y], [x + w, y], [x + w, y + d], [x, y + d]] });
const volume = (page: Page) => ip(page, (i) => i.volume && Math.round(i.volume / 1e6) / 1e3);
const guide = (page: Page) => page.getByTestId('guide');
const picked = (page: Page) => ip(page, (i) => i.picked.map((id: string) => i.forms.findIndex((f: any) => f.id === id)).sort());
const plan = (page: Page) =>
  page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    app.openView(store.query().views().find((v: any) => v.viewType === 'plan').id);
    app.viewport.fit();
  });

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

/** 솔리드 둘을 가로지르는 보이드 하나와, 떨어진 솔리드 하나 */
const CUT = [
  { profile: box(0, 0, 1000, 1000), start: 0, end: 1000 },
  { profile: box(2000, 0, 1000, 1000), start: 0, end: 1000 },
  { profile: box(-200, 250, 3400, 500), start: 500, end: 1200, void: true },
  { profile: box(5000, 0, 1000, 1000), start: 0, end: 1000 },
];

test('절단 해제와 절단: 아무것도 안 고르고 시작, 고른 채 시작', async ({ page }) => {
  await add(page, CUT);
  await expect.poll(() => volume(page), { timeout: 60_000 }).toBe(2.5);
  // 해제: 보이드를 클릭하면 걸린 둘 다. 떨어진 솔리드와의 관계는 그대로
  await rb(page, 'ip-uncut');
  await expect(guide(page)).toContainText('솔리드나 보이드를 클릭');
  await click(page, [5500, 0, 300]);
  await expect(page.getByTestId('toast')).toContainText('걸려 있는 절단이 없습니다');
  await click(page, [1500, 250, 850]);
  await expect(page.getByTestId('toast')).toContainText('절단 2개를 해제');
  await expect.poll(() => volume(page)).toBe(3);
  expect(await ip(page, (i) => i.forms[2].uncut.length)).toBe(2);
  // 절단: 솔리드 먼저 → 보이드
  await rb(page, 'ip-cut');
  await expect(guide(page)).toContainText('1/2 — 솔리드');
  await click(page, [500, 0, 200]);
  await expect(guide(page)).toContainText('2/2');
  await page.screenshot({ path: 'test-results/guide-cut.png' });
  await click(page, [1500, 250, 850]);
  await expect.poll(() => volume(page)).toBe(2.75);
  await page.keyboard.press('Escape');
  await expect(guide(page)).toBeHidden();
  // 보이드를 고른 채 [절단] → 솔리드만 클릭
  await click(page, [1500, 250, 850]);
  await rb(page, 'ip-cut');
  await expect(guide(page)).toContainText('고른 보이드로 자를 솔리드');
  await click(page, [2500, 0, 200]);
  await expect.poll(() => volume(page)).toBe(2.5);
  await page.keyboard.press('Escape');
  // 솔리드를 고른 채 [절단 해제] → 바로 풀리고 이어서 클릭
  await ip(page, (i, app) => (i.select(i.forms[0].id), app.refresh()));
  await rb(page, 'ip-uncut');
  await expect.poll(() => volume(page)).toBe(2.75);
  await click(page, [2500, 0, 200]);
  await expect.poll(() => volume(page)).toBe(3);
  await page.keyboard.press('Control+z');
  await expect.poll(() => volume(page)).toBe(2.75);
});

test('드래그 선택: 왼쪽 → 오른쪽은 온전히 든 것만, 오른쪽 → 왼쪽은 걸친 것까지. 여러 개를 옮기고 지운다', async ({ page }) => {
  await plan(page);
  await add(page, [
    { profile: box(0, 0, 1000, 1000), start: 0, end: 500 },
    { profile: box(2000, 0, 1000, 1000), start: 0, end: 500 },
    { profile: box(4000, 0, 3000, 1000), start: 0, end: 500 },
    { kind: 'sweep', plane: { z: 0 }, path: { points: [[0, 3000], [3000, 3000]] }, profile: box(-100, 0, 200, 200) },
  ]);
  await page.waitForFunction(() => !(window as any).__openbim.app.inPlace.computing, null, { timeout: 60_000 });
  const drag = async (a: number[], b: number[]) => {
    const [p, q] = [await xy(page, a), await xy(page, b)];
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 3 });
    await page.mouse.move(q.x, q.y, { steps: 3 });
  };
  await drag([-300, 1500, 0], [5000, -300, 0]);
  await expect(page.getByTestId('select-box')).not.toHaveClass(/crossing/);
  await page.mouse.up();
  expect(await picked(page)).toEqual([0, 1]);
  await drag([5000, -300, 0], [2500, 3300, 0]);
  await expect(page.getByTestId('select-box')).toHaveClass(/crossing/);
  await page.mouse.up();
  expect(await picked(page)).toEqual([1, 2, 3]);
  await expect(page.getByTestId('prop-form-picked')).toContainText('솔리드 3');
  await page.screenshot({ path: 'test-results/box-forms.png' });
  // 한 번 클릭 = 하나, Ctrl+클릭 = 더하기·빼기
  await click(page, [500, 500, 500]);
  expect(await picked(page)).toEqual([0]);
  await click(page, [2500, 500, 500], ['Control']);
  expect(await picked(page)).toEqual([0, 1]);
  // 한꺼번에 이동 → 되돌리기 한 번
  await page.keyboard.type('MV');
  await type(page, '0,0', '@0,-2000');
  expect(await ip(page, (i) => i.forms.slice(0, 3).map((f: any) => f.profile.outer[0][1]))).toEqual([-2000, -2000, 0]);
  await page.keyboard.press('Control+z');
  expect(await ip(page, (i) => i.forms.map((f: any) => f.kind ?? f.profile.outer[0][1]))).toEqual([0, 0, 0, 'sweep']);
  // 재료를 함께
  await ip(page, (i, app) => (i.select(i.forms.slice(0, 2).map((f: any) => f.id)), app.refresh()));
  await page.getByTestId('prop-form-material').selectOption({ label: '벽돌' });
  expect(await ip(page, (i) => i.forms.map((f: any) => !!f.material))).toEqual([true, true, false, false]);
  await page.keyboard.press('Delete');
  expect(await ip(page, (i) => i.forms.length)).toBe(2);
});

test('스윕: 경로 메뉴, 단계 안내, 끝 단면을 다르게 → 고치기 → 같게', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'ip-sweep');
  await expect(guide(page)).toContainText('스윕 1/2 — 경로');
  for (const id of ['tool-line', 'tool-arc', 'tool-pick', 'sk-pickEdges', 'sk-path3d']) await expect(page.getByTestId(`rb-${id}`)).toBeVisible();
  for (const id of ['tool-rect', 'tool-circle', 'tool-polygon', 'tool-offset', 'sk-op-mirrorPick']) await expect(page.getByTestId(`rb-${id}`)).toBeHidden();
  await page.keyboard.type('CI');
  await expect(page.getByTestId('toast')).toContainText('쓰지 않는 도구');
  await page.screenshot({ path: 'test-results/guide-path.png' });
  await type(page, '0,0', '3000,0');
  await rb(page, 'finish');
  await expect(guide(page)).toContainText('스윕 2/2 — 단면');
  await page.getByTestId('guide-end').check();
  await expect(guide(page)).toContainText('스윕 2/3 — 단면');
  await page.screenshot({ path: 'test-results/guide-profile.png' });
  await rb(page, 'tool-rect');
  await type(page, '-500,0', '1000,1000');
  await rb(page, 'finish');
  // 끝 단면: 시작 단면의 사본에서 시작
  await expect(guide(page)).toContainText('스윕 3/3 — 끝 단면');
  await expect(page.getByTestId('prop-loops')).toContainText('1');
  // 취소하면 시작 단면으로 돌아오고 그린 것이 남아 있다
  await rb(page, 'cancel');
  await expect(guide(page)).toContainText('스윕 2/3');
  await expect(page.getByTestId('prop-loops')).toContainText('1');
  await rb(page, 'finish');
  await rb(page, 'sk-clear');
  await rb(page, 'tool-rect');
  await type(page, '-200,0', '400,400');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/guide-end.png' });
  await rb(page, 'finish');
  await expect(guide(page)).toBeHidden();
  await expect.poll(() => volume(page), { timeout: 60_000 }).toBe(1.56);
  await expect(page.getByTestId('prop-form-end-profile')).toContainText('따로 있음');
  await page.screenshot({ path: 'test-results/sweep-end.png' });
  // 경로를 고쳐도, 시작 단면을 고쳐도 끝 단면은 남는다
  await rb(page, 'ip-editForm');
  await rb(page, 'finish');
  expect(await ip(page, (i) => !!i.forms[0].endProfile)).toBe(true);
  await rb(page, 'ip-editPath');
  await rb(page, 'finish');
  expect(await ip(page, (i) => !!i.forms[0].endProfile)).toBe(true);
  // 저장한 요소를 다시 열어도
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('tab-context')).toBeHidden();
  await page.evaluate(() => { const { app, store } = (window as any).__openbim; app.enterInPlace(store.query().all('element')[0].id); app.inPlace.select(app.inPlace.forms[0].id); app.refresh(); });
  await page.getByTestId('form-end-edit').click();
  await expect(guide(page)).toContainText('끝 단면을 고치고');
  await rb(page, 'cancel');
  await page.getByTestId('form-end-reset').click();
  await expect.poll(() => volume(page), { timeout: 60_000 }).toBe(3);
  // 있던 스윕에 끝 단면 더하기: 고치지 않고 완료하면 그대로 같다
  await page.getByTestId('form-end-edit').click();
  await rb(page, 'finish');
  expect(await ip(page, (i) => i.forms[0].endProfile ?? null)).toBeNull();
});
