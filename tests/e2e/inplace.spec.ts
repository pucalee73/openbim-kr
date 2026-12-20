import { expect, test, type Page } from '@playwright/test';

// 모델 인플레이스: 솔리드·보이드 익스트루전 → OCCT(Worker) 불리언 → [모델 완료] 명령 1회 → 다시 편집

const typeValue = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const setNum = async (page: Page, id: string, v: string) => {
  const el = page.getByTestId(id);
  await el.fill(v);
  await el.press('Enter');
};
const elements = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').length);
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

test('인플레이스: 솔리드 − 관통 보이드 → 체적(OCCT) → 모델 완료 → 실행 취소 → 다시 편집', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'inPlace');
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 모델 인플레이스');
  // 솔리드: 4000×3000, 시작 0 · 끝 3000
  await rb(page, 'ip-solid');
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 솔리드 익스트루전 스케치');
  await setNum(page, 'prop-sk-end', '3000');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await rb(page, 'finish');
  await expect(page.getByTestId('prop-ip-forms')).toContainText('솔리드 1개 · 보이드 0개');
  // 보이드: 1000×1000 관통 (윗면·아랫면이 솔리드와 겹침)
  await rb(page, 'ip-void');
  await typeValue(page, '1000,1000');
  await typeValue(page, '1000,1000');
  await rb(page, 'finish');
  await expect(page.getByTestId('prop-ip-forms')).toContainText('솔리드 1개 · 보이드 1개');
  // OCCT 결과: 36 − 3 = 33 m³ (첫 계산은 wasm 로딩 포함)
  await expect(page.getByTestId('prop-ip-volume')).toContainText('33.0000 m³', { timeout: 60_000 });
  // 보이드를 골라 끝을 1500으로 → 36 − 1.5 = 34.5
  await page.evaluate(() => (window as any).__openbim.app.inPlace.select((window as any).__openbim.app.inPlace.forms[1].id));
  await page.evaluate(() => (window as any).__openbim.app.refresh());
  await expect(page.getByTestId('prop-form-kind')).toHaveValue('void');
  await setNum(page, 'prop-form-end', '1500');
  await expect(page.getByTestId('prop-ip-volume')).toContainText('34.5000 m³', { timeout: 20_000 });
  // 끝 ≤ 시작은 거부
  await setNum(page, 'prop-form-end', '0');
  await expect(page.getByTestId('toast')).toHaveText('익스트루전 끝이 시작보다 커야 합니다');
  // 인플레이스 안 실행 취소 → 끝 3000
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('prop-ip-volume')).toContainText('33.0000 m³', { timeout: 20_000 });
  // 모델 완료 = 명령 1회
  expect(await elements(page)).toBe(0);
  await rb(page, 'ip-finish');
  expect(await elements(page)).toBe(1);
  await expect(page.getByTestId('prop-volume')).toContainText('33.0000 m³', { timeout: 20_000 });
  await page.keyboard.press('Control+z');
  expect(await elements(page)).toBe(0);
  await page.keyboard.press('Control+y');
  expect(await elements(page)).toBe(1);
  // 다시 편집: 형상 둘이 그대로, 취소하면 모델 그대로
  await page.evaluate(() => (window as any).__openbim.app.select((window as any).__openbim.store.query().all('element')[0].id));
  await rb(page, 'editSketch');
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 모델 인플레이스 편집');
  await expect(page.getByTestId('prop-ip-forms')).toContainText('솔리드 1개 · 보이드 1개');
  await rb(page, 'ip-cancel');
  expect(await elements(page)).toBe(1);
  // IFC: CSG 불리언 트리 + OCCT 체적
  await page.keyboard.press('Escape');
  await rb(page, 'ifc');
  await expect(page.getByTestId('ifc-text')).toHaveValue(/IFCBOOLEANRESULT\(\.DIFFERENCE\./);
  await expect(page.getByTestId('ifc-text')).toHaveValue(/IFCQUANTITYVOLUME\('Volume',\$,\$,33\./, { timeout: 20_000 });
});

test('인플레이스: 솔리드 없이 완료하면 거부, 모델 취소하면 아무것도 안 생김', async ({ page }) => {
  await rb(page, 'inPlace');
  await rb(page, 'ip-void');
  await typeValue(page, '0,0');
  await typeValue(page, '1000,1000');
  await rb(page, 'finish');
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('toast')).toHaveText('솔리드 형상이 하나 이상 있어야 합니다');
  await rb(page, 'ip-cancel');
  expect(await elements(page)).toBe(0);
  await expect(page.getByTestId('tab-context')).toBeHidden();
});
