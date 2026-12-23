import { expect, test, type Page } from '@playwright/test';

// 스케치 선분 단위 편집 (레빗 스케치처럼): 직사각형도 변 하나씩 고르고, 끌어 밀고 당기면 이어진 선이 늘어나고, 지우고 자른다.

const state = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__openbim.app.sketch.session.state;
    const r = (l: number[][]) => l.map((v) => [v[0], v[1]]);
    return { loops: s.loops.map(r), opens: s.opens.map(r) };
  });
const sorted = (l: number[][]) => l.map((v) => `${v[0]},${v[1]}`).sort();

async function planView(page: Page, cx = 4000, cy = 2000, half = 5000) {
  await page.evaluate(([x, y, h]) => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 2;
    v.view.phi = Math.PI / 2 - 1e-4;
    v.view.target.set(x, y, 0);
    v.view.halfHeight = h;
    v.updateCamera();
  }, [cx, cy, half]);
}

async function screen(page: Page, x: number, y: number) {
  return page.evaluate(([x, y]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, 0);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y]);
}

async function typeValue(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

async function clickAt(page: Page, x: number, y: number, button: 'left' | 'right' = 'left') {
  const p = await screen(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y, { button });
}

/** 모델 좌표에서 끌기 */
async function dragModel(page: Page, from: [number, number], to: [number, number]) {
  const a = await screen(page, ...from);
  const b = await screen(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const hint = (page: Page) => page.getByTestId('status-hint');

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await planView(page);
  await page.evaluate(() => (window as any).__openbim.app.enterSketch());
  // 직사각형 0,0 – 6000,4000
  await typeValue(page, '0,0');
  await typeValue(page, '6000,4000');
  await page.keyboard.press('Escape'); // 수정 도구
});

test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('직사각형의 변 하나를 골라 끌면 평행 이동, 이웃 변은 늘어난다 · 숫자로 밀기 · 실행 취소', async ({ page }) => {
  await clickAt(page, 6000, 2000);
  await expect(hint(page)).toContainText('선 1개 선택됨');
  // 오른쪽 변을 1000 바깥으로 (세로로 흔들려도 법선 방향만)
  await dragModel(page, [6000, 2000], [7000, 2600]);
  let s = await state(page);
  expect(s.loops).toHaveLength(1);
  expect(sorted(s.loops[0]!)).toEqual(sorted([[0, 0], [7000, 0], [7000, 4000], [0, 4000]]));
  await expect(hint(page)).toContainText('선 1개 선택됨'); // 민 변은 선택된 채로
  // 숫자: 커서 쪽(안쪽)으로 2000
  const p = await screen(page, 5000, 2000);
  await page.mouse.move(p.x, p.y);
  await typeValue(page, '2000');
  await expect(page.getByTestId('toast')).toHaveText('2000 mm 밀기');
  s = await state(page);
  expect(sorted(s.loops[0]!)).toEqual(sorted([[0, 0], [5000, 0], [5000, 4000], [0, 4000]]));
  // 길이가 딱 0이 되면 거부
  const far = await screen(page, 2000, 2000);
  await page.mouse.move(far.x, far.y);
  await typeValue(page, '5000');
  await expect(page.getByTestId('toast')).toContainText('길이가 0');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  s = await state(page);
  expect(sorted(s.loops[0]!)).toEqual(sorted([[0, 0], [6000, 0], [6000, 4000], [0, 4000]]));
});

test('변 하나 지우기 → ㄷ자 열린 선, Tab으로 이어진 선 전체 고르기', async ({ page }) => {
  await clickAt(page, 3000, 4000);
  await page.keyboard.press('Delete');
  let s = await state(page);
  expect(s.loops).toHaveLength(0);
  expect(s.opens).toHaveLength(1);
  expect(s.opens[0]).toHaveLength(4);
  // Tab: 이어진 선 모두
  const p = await screen(page, 0, 2000);
  await page.mouse.move(p.x, p.y);
  await page.keyboard.press('Tab');
  await expect(hint(page)).toContainText('이어진 선 모두');
  await page.mouse.click(p.x, p.y);
  await expect(hint(page)).toContainText('선 3개 선택됨');
  await page.keyboard.press('Delete');
  s = await state(page);
  expect(s.loops.length + s.opens.length).toBe(0);
});

test('직사각형을 가로지르는 선과 직사각형 변을 코너로 자르기(TR), 루프 변끼리도', async ({ page }) => {
  await rb(page, 'tool-line');
  await typeValue(page, '3000,-1000');
  await typeValue(page, '3000,5000');
  await clickAt(page, 8000, 5000, 'right');
  await rb(page, 'tool-trim');
  await clickAt(page, 1000, 4000); // 윗변 왼쪽을 남김
  await clickAt(page, 3000, 1000); // 세로선 아래쪽을 남김
  await expect(page.getByTestId('toast')).toHaveText('코너로 자르기/연장');
  const s = await state(page);
  // 윗변이 (3000,4000)에서 세로선과 이어짐: 남은 선들이 x=3000에서 만난다
  const all = [...s.loops, ...s.opens].flat().map((v) => `${v[0]},${v[1]}`);
  expect(all).toContain('3000,4000');
  expect(all).not.toContain('3000,5000');
  await page.screenshot({ path: 'test-results/sketch-trim.png' });
});

test('변 하나 이동(MV)하면 이웃 변이 따라 늘어난다', async ({ page }) => {
  await clickAt(page, 3000, 4000); // 윗변
  await rb(page, 'sk-op-move');
  await clickAt(page, 0, 4000); // 기준점 (끝점 스냅)
  await typeValue(page, '@0,1000');
  const s = await state(page);
  expect(s.loops).toHaveLength(1);
  expect(sorted(s.loops[0]!)).toEqual(sorted([[0, 0], [6000, 0], [6000, 5000], [0, 5000]]));
});

test('변을 반대편 너머까지 끌면 줄었다가 다시 길어진다. 길이 0인 자리에서 놓으면 취소', async ({ page }) => {
  await clickAt(page, 6000, 2000);
  await dragModel(page, [6000, 2000], [0, 2000]); // 왼쪽 변과 겹치는 자리
  await expect(page.getByTestId('toast')).toContainText('취소했습니다');
  expect(sorted((await state(page)).loops[0]!)).toEqual(sorted([[0, 0], [6000, 0], [6000, 4000], [0, 4000]]));
  await dragModel(page, [6000, 2000], [-1500, 2000]);
  expect(sorted((await state(page)).loops[0]!)).toEqual(sorted([[-1500, 0], [0, 0], [0, 4000], [-1500, 4000]]));
  // 뒤집힌 뒤에도 계속 끌 수 있고, 완료하면 요소가 된다
  await expect(hint(page)).toContainText('선 1개 선택됨');
  await dragModel(page, [-1500, 2000], [2000, 2000]);
  expect(sorted((await state(page)).loops[0]!)).toEqual(sorted([[0, 0], [2000, 0], [2000, 4000], [0, 4000]]));
  await rb(page, 'finish');
  expect(await page.evaluate(() => (window as any).__openbim.store.query().all('element').length)).toBe(1);
});

test('선 분할(SL): 클릭한 자리에서 나누기 → 한쪽만 지우기, 교차점·중간점 스냅, 두 점 사이 끊기', async ({ page }) => {
  await page.keyboard.type('SL');
  await expect(page.getByTestId('rb-tool-split')).toHaveClass(/on/);
  await clickAt(page, 2000, 0);
  let s = await state(page);
  expect(sorted(s.loops[0]!)).toEqual(sorted([[0, 0], [2000, 0], [6000, 0], [6000, 4000], [0, 4000]]));
  // 중간점: 오른쪽 변 가운데에서 6 px 아래
  const p = await screen(page, 6000, 2000);
  await page.mouse.move(p.x, p.y + 6);
  await expect(page.locator('.lbl', { hasText: '중간점' })).toBeVisible();
  await page.screenshot({ path: 'test-results/split.png' });
  await page.mouse.click(p.x, p.y + 6);
  expect((await state(page)).loops[0]).toContainEqual([6000, 2000]);
  await expect(page.getByTestId('toast')).toContainText('둘로 나눔');
  await page.keyboard.press('Control+z');
  // 나눈 조각 하나만 지우기
  await page.keyboard.type('MD');
  await clickAt(page, 4000, 0);
  await page.keyboard.press('Delete');
  s = await state(page);
  expect(s.loops).toHaveLength(0);
  expect(sorted(s.opens[0]!)).toEqual(sorted([[0, 0], [2000, 0], [6000, 0], [6000, 4000], [0, 4000]]));
  // 가로지르는 선과의 교차점에 붙는다
  await rb(page, 'tool-line');
  await typeValue(page, '3111,3000');
  await typeValue(page, '3111,5000');
  await page.keyboard.press('Escape');
  await page.keyboard.type('SL');
  const x = await screen(page, 3111, 4000);
  await page.mouse.move(x.x + 6, x.y + 1);
  await expect(page.locator('.lbl', { hasText: '교차점' })).toBeVisible();
  // 두 점 사이 끊기
  await page.getByTestId('opt-split-inner').check();
  await clickAt(page, 1000, 4000);
  await expect(hint(page)).toContainText('둘째 점');
  await page.keyboard.press('Escape'); // 첫 점만 해제
  await expect(hint(page)).toContainText('첫 점을 클릭');
  await clickAt(page, 1000, 4000);
  await clickAt(page, 2000, 4000);
  s = await state(page);
  const has = (a: number[]) => s.opens.some((o: number[][]) => o.some((v) => v[0] === a[0] && v[1] === a[1]));
  expect(has([1000, 4000]) && has([2000, 4000])).toBe(true);
  expect(s.opens).toHaveLength(3);
  await page.keyboard.press('Control+z');
  expect((await state(page)).opens).toHaveLength(2);
});
