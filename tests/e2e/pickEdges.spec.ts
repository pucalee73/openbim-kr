import { expect, test, type Page } from '@playwright/test';

// 스윕 경로를 기존 모델의 3D 모서리로 고르기, 불리언 결과 모서리의 선 선택

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const hint = (page: Page) => page.getByTestId('status-hint');
const tab = (page: Page) => page.getByTestId('tab-context');
const at = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const hover = async (page: Page, x: number, y: number, z: number) => {
  const p = await at(page, x, y, z);
  await page.mouse.move(p.x - 2, p.y);
  await page.mouse.move(p.x, p.y);
  return p;
};
const click = async (page: Page, x: number, y: number, z: number) => {
  const p = await hover(page, x, y, z);
  await page.mouse.click(p.x, p.y);
};
const volume = (page: Page, v: number) => expect(page.getByTestId('prop-ip-volume')).toHaveText(new RegExp(`${v.toFixed(4)} m³`), { timeout: 60_000 });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  // D자 판 (직선 + 접하는 반원), 0~300
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    o.app.run({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[0, 0], [2000, 0], [2000, 2000], [0, 2000]], arcs: [{ edge: 1, mid: [3000, 1000] }], height: 300 } });
    o.app.select(null);
    o.viewport.fit();
  });
  await rb(page, 'inPlace');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('윗면 둘레를 Tab으로 한꺼번에 골라 스윕 (호 포함, 높이 자동)', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'ip-sweep');
  await rb(page, 'sk-pickEdges');
  await expect(hint(page)).toContainText('경로로 쓸 모서리 클릭');
  await hover(page, 1000, 0, 300);
  await page.keyboard.press('Tab');
  await expect(hint(page)).toContainText('이어진 모서리 모두');
  await click(page, 1000, 0, 300);
  await expect(page.getByTestId('prop-picked-edges')).toContainText('4');
  await page.screenshot({ path: 'test-results/pick-edges.png' });
  await page.keyboard.press('Enter');
  await expect(tab(page)).toHaveText('수정 | 솔리드 스윕 — 경로 스케치');
  await expect(page.getByTestId('prop-sk-planeZ')).toHaveValue('300.00');
  await expect(page.getByTestId('prop-loops')).toContainText('1');
  await rb(page, 'finish');
  await rb(page, 'tool-rect');
  await type(page, '0,0', '100,150'); // 오른쪽 = 바깥
  await rb(page, 'finish');
  // 바깥으로 100, 위로 150: 직각 모서리 둘은 마이터, 반원은 바깥 반지름 1100
  const area = 2000 * 100 * 3 + 2 * 100 * 100 + (Math.PI * (1100 ** 2 - 1000 ** 2)) / 2;
  await volume(page, (area * 150) / 1e9);
  await expect.poll(() => page.evaluate(() => !(window as any).__openbim.viewport.anim)).toBe(true);
  await page.screenshot({ path: 'test-results/pick-edges-sweep.png' });
});

test('한 변씩 고르기·빼기, 갈라지면 거부, 가려진 모서리는 안 잡힘, 취소하면 경로 스케치로', async ({ page }) => {
  await rb(page, 'ip-sweep');
  await rb(page, 'sk-pickEdges');
  // 뒤쪽 아래 모서리(y = 2000, z = 0)는 판에 가려 안 잡힌다
  await hover(page, 700, 2000, 0);
  expect(await page.evaluate(() => (window as any).__openbim.app.op.hover)).toBeNull();
  await click(page, 1000, 0, 300);
  await click(page, 0, 0, 150); // 수직 모서리: 앞 변과 같은 수직면(y = 0)
  await expect(page.getByTestId('prop-picked-edges')).toContainText('2');
  await click(page, 0, 1000, 300); // 옆 변은 그 면 위가 아님
  await expect(page.getByTestId('prop-picked-edges')).toContainText('3');
  // 세 모서리는 한 꼭짓점에서 갈라져 경로가 안 된다
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast')).toContainText('하나로 이어지지 않습니다');
  await click(page, 0, 0, 150); // 빼기
  await expect(page.getByTestId('prop-picked-edges')).toContainText('2');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prop-picked-edges')).toContainText('0');
  await page.keyboard.press('Escape');
  await expect(tab(page)).toHaveText('수정 | 솔리드 스윕 — 경로 스케치');
  // 선을 그리고 나면 모서리 선택은 꺼짐
  await rb(page, 'tool-line');
  await type(page, '0,0', '100,0');
  await expect(page.getByTestId('rb-sk-pickEdges')).toBeDisabled();
});

test('편집 중인 인플레이스의 불리언 결과 모서리: 보이드 구멍 둘레로 스윕, 스케치 선 선택도', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'ip-solid');
  await page.getByTestId('prop-sk-end').fill('500');
  await page.getByTestId('prop-sk-end').press('Enter');
  await rb(page, 'tool-rect');
  await type(page, '5000,0', '3000,3000');
  await rb(page, 'finish');
  await rb(page, 'ip-void');
  await page.getByTestId('prop-sk-end').fill('800');
  await page.getByTestId('prop-sk-end').press('Enter');
  await type(page, '6000,1000', '1000,1000');
  await rb(page, 'finish');
  await volume(page, (9 - 1) * 0.5);
  // 보이드는 0~800이지만 결과의 모서리는 윗면 500에 있다
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    o.app.inPlace.select(null);
    o.viewport.fit();
  });
  await rb(page, 'ip-sweep');
  await rb(page, 'sk-pickEdges');
  await hover(page, 6500, 2000, 500);
  await page.keyboard.press('Tab');
  await click(page, 6500, 2000, 500);
  await expect(page.getByTestId('prop-picked-edges')).toContainText('4');
  await page.getByTestId('op-edges-done').click();
  await expect(page.getByTestId('prop-sk-planeZ')).toHaveValue('500.00');
  await rb(page, 'finish');
  await rb(page, 'tool-rect');
  await type(page, '0,0', '100,100');
  await rb(page, 'finish');
  await volume(page, 4 + (1.2 ** 2 - 1) * 0.1);
  await rb(page, 'ip-finish');
  // 다른 인플레이스 스케치의 [선 선택]에서 불리언 결과의 새 모서리(1200 테두리)를 잡는다
  await expect(page.getByTestId('prop-volume')).toContainText('m³', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-pick');
  await click(page, 6500, 900, 600);
  expect(await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.opens)).toEqual([expect.arrayContaining([[5900, 900], [7100, 900]])]);
});
