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
  // 시작 = 끝은 거부
  await setNum(page, 'prop-form-end', '0');
  await expect(page.getByTestId('toast')).toHaveText('익스트루전 시작과 끝이 같으면 안 됩니다');
  // 끝을 시작보다 아래로(음수): 보이드가 0~−1000 — 솔리드(0~3000) 밖이라 체적 36
  await setNum(page, 'prop-form-end', '-1000');
  await expect(page.getByTestId('prop-form-end')).toHaveValue('-1000.00');
  await expect(page.getByTestId('prop-ip-volume')).toContainText('36.0000 m³', { timeout: 20_000 });
  await page.keyboard.press('Control+z');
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
  await rb(page, 'editModel');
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

test('메뉴: 메인에는 익스트루전 없이 모델 인플레이스, 선택하면 [모델 편집]', async ({ page }) => {
  await expect(page.getByTestId('rb-extrude')).toHaveCount(0);
  await expect(page.getByTestId('rb-inPlace')).toBeVisible();
  await expect(page.getByTestId('rb-editModel')).toBeDisabled();
  await expect(page.getByTestId('rb-editSketch')).toHaveCount(0);
  // 메인에서 EX는 아무것도 안 함
  await page.keyboard.type('EX');
  await expect(page.getByTestId('tab-context')).toBeHidden();
  // 인플레이스 편집 중 [스케치 편집]은 형상을 골라야 켜짐
  await rb(page, 'inPlace');
  await expect(page.getByTestId('rb-ip-editForm')).toBeDisabled();
});

test('인플레이스 형상 그립: 윗면 = 끝, 아랫면 = 시작, 옆면 = 변 밀기, 원 = 반지름, 드래그 + 거리 입력, 실행 취소', async ({ page }) => {
  test.setTimeout(90_000);
  const forms = () => page.evaluate(() => (window as any).__openbim.app.inPlace.forms.map((f: any) => ({ s: f.start, e: f.end, outer: f.profile.outer, void: !!f.void })));
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await rb(page, 'finish');
  await rb(page, 'ip-void');
  await rb(page, 'tool-circle');
  await typeValue(page, '2000,1500');
  await typeValue(page, '500');
  await rb(page, 'finish');
  await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 4;
    v.view.phi = 0.55;
    v.updateCamera();
    v.fit();
  });
  // 솔리드 고르기 → 윗면 그립 클릭 + 500 → 끝 3500
  await page.evaluate(() => (window as any).__openbim.app.inPlace.select((window as any).__openbim.app.inPlace.forms[0].id));
  await page.evaluate(() => (window as any).__openbim.app.refresh());
  await expect(page.getByTestId('grip-top')).toBeVisible();
  await page.getByTestId('grip-top').click();
  await typeValue(page, '500');
  expect((await forms())[0]).toMatchObject({ s: 0, e: 3500 });
  // 아랫면 그립 −200(아래로 = 바깥 방향 +200) → 시작 −200
  await page.getByTestId('grip-bottom').click();
  await typeValue(page, '200');
  expect((await forms())[0]).toMatchObject({ s: -200, e: 3500 });
  // 옆면(변 1: x = 4000) +1000 → x = 5000
  await page.getByTestId('grip-1').click();
  await typeValue(page, '1000');
  expect((await forms())[0].outer).toContainEqual([5000, 3000]);
  // 드래그: 윗면 그립을 위로 끌면 끝이 커진다
  // 그립은 다음 화면 갱신 때 다시 놓인다 — 보일 때까지 기다린다
  await expect(page.getByTestId('grip-top')).toBeVisible();
  await expect.poll(async () => (await page.getByTestId('grip-top').boundingBox()) !== null).toBe(true);
  const g = await page.getByTestId('grip-top').boundingBox();
  await page.mouse.move(g!.x + g!.width / 2, g!.y + g!.height / 2);
  await page.mouse.down();
  await page.mouse.move(g!.x + g!.width / 2, g!.y - 40, { steps: 8 });
  await page.mouse.up();
  expect((await forms())[0].e).toBeGreaterThan(3500);
  // 실행 취소 → 3500
  await page.keyboard.press('Control+z');
  expect((await forms())[0].e).toBe(3500);
  // 보이드 원: 반지름 그립 +300 → 지름 1600 (속성창 체적으로 확인)
  await page.evaluate(() => (window as any).__openbim.app.inPlace.select((window as any).__openbim.app.inPlace.forms[1].id));
  await page.evaluate(() => (window as any).__openbim.app.refresh());
  await page.getByTestId('grip-radius').click();
  await typeValue(page, '300');
  const xs = (await forms())[1].outer.map((p: number[]) => p[0]).sort((a: number, b: number) => a - b);
  expect(xs).toEqual([1200, 2800]);
  // 형상이 깨지면 거부: 끝을 시작 아래로
  await page.getByTestId('grip-top').click();
  await typeValue(page, '-5000');
  await expect(page.getByTestId('toast')).toContainText('형상');
  // 체적 = 솔리드 5000×3000×3700(−200~3500) − 보이드 π·800²×3000(0~3000)
  const v = (5000 * 3000 * 3700 - Math.PI * 800 ** 2 * 3000) / 1e9;
  await expect(page.getByTestId('prop-ip-volume')).toContainText(`${v.toFixed(4)} m³`, { timeout: 60_000 });
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-volume')).toContainText(`${v.toFixed(4)} m³`, { timeout: 20_000 });
});

test('익스트루전 하나짜리 인플레이스도 체적이 나온다', async ({ page }) => {
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const r = o.app.run({ command: 'inPlace.create', args: { levelId: o.store.query().levels()[0].id, forms: [{ profile: [[0, 0], [2000, 0], [2000, 1000], [0, 1000]], start: -100, end: 100 }] } });
    o.app.select(r.result.elementId);
  });
  await expect(page.getByTestId('prop-volume')).toContainText('0.4000 m³');
});
