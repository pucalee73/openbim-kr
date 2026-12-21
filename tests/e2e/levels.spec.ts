import { expect, test, type Page } from '@playwright/test';

// 레벨(작업 4): 레벨 추가·높이 편집·현재 작업 레벨·요소 기준 레벨 바꾸기를 실제 조작으로 확인한다.

const zOf = (page: Page) =>
  page.evaluate(() => {
    const o = (window as any).__openbim;
    const q = o.store.query();
    return q.all('element').map((e: any) => q.baseZ(e, o.store.registry));
  });
const typeValue = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};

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

test('레벨 추가 → 현재 작업 레벨, 그 레벨에 스케치 → 높이 편집으로 요소가 따라 움직임 → 기준 레벨 바꾸기', async ({ page }) => {
  // 레벨 추가: 높이로 이름을 짓고(순번 없음) 현재 작업 레벨이 된다
  await page.getByTestId('level-add').click();
  await expect(page.getByTestId('toast')).toHaveText('레벨 +3000 추가 — 현재 작업 레벨로');
  await expect(page.getByTestId('status-level')).toHaveValue(await page.evaluate(() => (window as any).__openbim.store.query().levels()[1].id));
  expect(await page.evaluate(() => (window as any).__openbim.viewport.gridZ)).toBe(3000);
  // 그 레벨에 스케치
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await expect(page.getByTestId('prop-sk-level')).toHaveValue(await page.evaluate(() => (window as any).__openbim.store.query().levels()[1].id));
  await typeValue(page, '0,0');
  await typeValue(page, '3000,2000');
  await page.getByTestId('rb-finish').click();
  expect(await zOf(page)).toEqual([3000]);
  await expect(page.getByTestId('prop-level')).toContainText('레벨 +3000');
  // 레벨 높이 편집 → 요소가 따라 움직임 (선택을 풀어 프로젝트 속성으로)
  await page.keyboard.press('Escape');
  const z = page.getByTestId('level-z-레벨 +3000');
  await z.fill('3600');
  await z.press('Enter');
  expect(await zOf(page)).toEqual([3600]);
  // 이름 바꾸기
  const name = page.getByTestId('level-name-레벨 +3000');
  await name.fill('2층');
  await name.press('Enter');
  await expect(page.getByTestId('status-level')).toContainText('2층 (3600)');
  // 요소가 있는 레벨은 지울 수 없음
  await page.getByTestId('level-del-2층').click();
  await expect(page.getByTestId('toast')).toContainText('레벨에 요소가 1개 있음');
  // 요소 기준 레벨 바꾸기 (간격띄우기 유지 → 새 레벨 높이로)
  await page.evaluate(() => (window as any).__openbim.app.select((window as any).__openbim.store.query().all('element')[0].id));
  const level1 = await page.evaluate(() => (window as any).__openbim.store.query().levels()[0].id);
  await page.getByTestId('prop-level').selectOption(level1);
  expect(await zOf(page)).toEqual([0]);
  await page.keyboard.press('Control+z');
  expect(await zOf(page)).toEqual([3600]);
});

test('스케치 중 작업 레벨 바꾸기: 그린 선이 새 레벨 높이로 옮겨 가고, 편집 중엔 바꿀 수 없음', async ({ page }) => {
  await page.getByTestId('level-add').click();
  const [l1, l2] = await page.evaluate(() => (window as any).__openbim.store.query().levels().map((l: any) => l.id));
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await typeValue(page, '0,0');
  await typeValue(page, '2000,2000');
  await page.getByTestId('status-level').selectOption(l1);
  expect(await page.evaluate(() => (window as any).__openbim.app.sketch.z)).toBe(0);
  expect(await page.evaluate(() => (window as any).__openbim.viewport.gridZ)).toBe(0);
  await page.getByTestId('prop-sk-level').selectOption(l2);
  expect(await page.evaluate(() => (window as any).__openbim.app.sketch.z)).toBe(3000);
  await page.getByTestId('rb-finish').click();
  expect(await zOf(page)).toEqual([3000]);
  // 스케치 편집: 요소의 레벨 고정
  await page.getByTestId('rb-editModel').click();
  await expect(page.getByTestId('prop-workplane')).toContainText('레벨 +3000 · Z = 3000');
  await expect(page.getByTestId('status-level')).toBeDisabled();
});
