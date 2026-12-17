import { expect, test, type Page } from '@playwright/test';

// 편집기 조작 테스트: 실제 마우스·키보드 입력으로 스케치 → 명령 → 모델을 확인한다.

const app = (page: Page) => page.evaluate(() => (window as any).__openbim.app);
const count = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').length);
const undoLabel = (page: Page) => page.evaluate(() => (window as any).__openbim.store.undoLabel ?? null);

/** 평면 시점으로 고정 (뷰큐브 '위'와 같음) */
async function planView(page: Page, cx = 6000, cy = 3000, half = 7000) {
  await page.evaluate(([x, y, h]) => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 2;
    v.view.phi = Math.PI / 2 - 1e-4;
    v.view.target.set(x, y, 0);
    v.view.halfHeight = h;
    v.updateCamera();
  }, [cx, cy, half]);
}

/** 모델 좌표 → 페이지 좌표 */
async function screen(page: Page, x: number, y: number, z = 0) {
  return page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z]);
}

async function typeValue(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await planView(page);
});

test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('직사각형을 숫자로 그려 완료 → 요소 1개, 실행 취소 1단계', async ({ page }) => {
  await rb(page, 'extrude');
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 익스트루전 작성');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await expect(page.getByTestId('prop-loops')).toContainText('1개');
  await rb(page, 'finish');
  expect(await count(page)).toBe(1);
  expect(await undoLabel(page)).toBe('익스트루전 만들기');
  await expect(page.getByTestId('prop-footprintArea')).toContainText('12.0000 m²');
  await page.keyboard.press('Control+z');
  expect(await count(page)).toBe(0);
  await page.keyboard.press('Control+y');
  expect(await count(page)).toBe(1);
});

test('호·원·다각형·모깎기·간격띄우기 → 루프마다 요소, 명령 1회', async ({ page }) => {
  await rb(page, 'extrude');
  // 직사각형 + 한 모서리 모깎기
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await rb(page, 'tool-fillet');
  const corner = await screen(page, 4000, 3000);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.click(corner.x, corner.y);
  await expect(page.getByTestId('toast')).toHaveText('R 300 모깎기');
  // 바깥쪽 간격띄우기 (아래 변 바로 밖을 클릭)
  await rb(page, 'tool-offset');
  const below = await screen(page, 2000, -15);
  await page.mouse.move(below.x, below.y);
  await page.mouse.click(below.x, below.y);
  await expect(page.getByTestId('toast')).toHaveText('바깥쪽으로 100 mm 간격띄우기');
  // 원
  await rb(page, 'tool-circle');
  await typeValue(page, '8000,1500');
  await typeValue(page, '1000');
  // 선 → 호(반지름 입력) → 선으로 D자형, Enter로 닫기
  await rb(page, 'tool-line');
  await typeValue(page, '11000,0');
  await typeValue(page, '15000,0');
  await rb(page, 'tool-arc');
  await typeValue(page, '15000,3000');
  await typeValue(page, '2000');
  await rb(page, 'tool-line');
  await typeValue(page, '11000,3000');
  await page.keyboard.press('Enter');
  // 정육각형
  await rb(page, 'tool-polygon');
  await typeValue(page, '0,6000');
  await typeValue(page, '1000');
  await expect(page.getByTestId('prop-loops')).toContainText('5개');
  // 스케치 안 실행 취소·다시 실행
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('prop-loops')).toContainText('4개');
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('prop-loops')).toContainText('5개');

  await rb(page, 'finish');
  expect(await count(page)).toBe(5);
  const arcs = await page.evaluate(() =>
    (window as any).__openbim.store.query().all('element').map((e: any) => e.recipe.profile.arcs?.length ?? 0).sort(),
  );
  expect(arcs).toEqual([0, 1, 1, 1, 2]);
  await page.keyboard.press('Control+z');
  expect(await count(page)).toBe(0); // 다섯 개가 실행 취소 1단계
});

test('그립 클릭으로 높이 입력, 속성창으로 높이 변경', async ({ page }) => {
  await rb(page, 'extrude');
  await typeValue(page, '0,0');
  await typeValue(page, '3000,3000');
  await rb(page, 'finish');
  // 3D 시점에서 윗면 그립 클릭 → +500
  await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 4;
    v.view.phi = 0.5;
    v.updateCamera();
    v.fit();
  });
  const grip = page.getByTestId('grip-top');
  await expect(grip).toBeVisible();
  await grip.click();
  await typeValue(page, '500');
  await expect(page.getByTestId('prop-height')).toHaveValue('3500.00');
  expect(await undoLabel(page)).toBe('익스트루전 편집');
  await page.getByTestId('prop-height').fill('2400');
  await page.getByTestId('prop-height').press('Enter');
  await expect(page.getByTestId('prop-height')).toHaveValue('2400.00');
  expect(await undoLabel(page)).toBe('속성 변경');
});

test('더블클릭 스케치 편집: 꼭짓점 드래그 후 완료하면 같은 요소가 바뀐다', async ({ page }) => {
  await rb(page, 'extrude');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await rb(page, 'finish');
  const id = await page.evaluate(() => (window as any).__openbim.app.selected);
  const inside = await screen(page, 2000, 1500, 3000);
  await page.mouse.dblclick(inside.x, inside.y);
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 익스트루전 편집');
  const v = await screen(page, 4000, 3000);
  const to = await screen(page, 5000, 3000);
  await page.mouse.move(v.x, v.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await rb(page, 'finish');
  const outer = await page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'element').recipe.profile.outer, id);
  expect(outer).toContainEqual([5000, 3000]);
  expect(await count(page)).toBe(1);
  expect(await undoLabel(page)).toBe('익스트루전 편집');
});

test('IFC 내보내기: 호는 IfcIndexedPolyCurve로', async ({ page }) => {
  await rb(page, 'extrude');
  await rb(page, 'tool-circle');
  await typeValue(page, '0,0');
  await typeValue(page, '1000');
  await rb(page, 'finish');
  await rb(page, 'ifc');
  await expect(page.getByTestId('ifc-dialog')).toBeVisible();
  const text = await page.getByTestId('ifc-text').inputValue();
  expect(text).toContain("FILE_SCHEMA(('IFC4'))");
  expect(text.match(/IFCARCINDEX\(/g)).toHaveLength(2);
  await expect(page.getByTestId('ifc-download')).toHaveAttribute('download', /\.ifc$/);
  await page.getByTestId('ifc-close').click();
  await expect(page.getByTestId('ifc-dialog')).toBeHidden();
});
