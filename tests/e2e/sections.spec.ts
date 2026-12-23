import { expect, test, type Page } from '@playwright/test';

// 단면도·입면도: 평면도에 단면선 → 단면도, 기호 편집, 레벨선, 기본 입면도

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z]);
const click = async (page: Page, x: number, y: number) => {
  const q = await at(page, x, y);
  await page.mouse.move(q.x - 1, q.y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y);
};
const dragTo = async (page: Page, from: readonly [number, number], to: readonly [number, number]) => {
  const [a, b] = [await at(page, ...from), await at(page, ...to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.up();
};
const section = (page: Page) => page.evaluate(() => { const v = (window as any).__openbim.store.query().views().find((v: any) => v.viewType === 'section'); return v && { line: v.line, depth: v.depth, name: v.name }; });
const active = (page: Page) => page.evaluate(() => (window as any).__openbim.app.activeView().name);
const cam = (page: Page) => page.evaluate(() => { const v = (window as any).__openbim.viewport.view; return { theta: v.theta, phi: v.phi }; });

/** 두 층 상자: 바깥 6000×4000×6000, 안을 파낸 방 + 앞쪽(−Y)의 낮은 상자 */
const model = (page: Page) =>
  page.evaluate(async () => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    const rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    o.app.run({ command: 'level.create', args: { elevation: 3000, name: '2층' } });
    o.app.run({ command: 'inPlace.create', args: { levelId, forms: [{ profile: rect(0, 0, 6000, 4000), end: 6000 }, { void: true, profile: rect(200, 200, 5800, 3800), start: 200, end: 2800 }, { void: true, profile: rect(200, 200, 5800, 3800), start: 3200, end: 5800 }] } });
    o.app.run({ command: 'extrusion.create', args: { levelId, profile: rect(1000, -3000, 2000, -2000), height: 1000 } });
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

test('평면도에서 단면선 → 더블클릭해 단면도: 잘린 면 외곽선, 앞쪽은 안 보이고 레벨 높이를 클릭해 고친다', async ({ page }) => {
  test.setTimeout(90_000);
  await model(page);
  await page.getByTestId('browser-view-레벨 1').click();
  await rb(page, 'view-section');
  await expect(page.getByTestId('status-hint')).toContainText('왼쪽 끝');
  await click(page, -1000, 1500);
  await click(page, 7000, 1500);
  expect(await section(page)).toEqual({ line: [[-1000, 1500], [7000, 1500]], depth: 3000, name: '단면 Y 1500' }); // 모델 끝(4000)까지 2500 + 500
  await expect(page.getByTestId('section-단면 Y 1500')).toHaveClass('on');
  await expect(page.getByTestId('prop-view-section-depth')).toHaveValue('3000.00');
  await page.screenshot({ path: 'test-results/section-plan.png' });
  // 더블클릭 → 단면도
  const q = await at(page, 5000, 1500);
  await page.mouse.dblclick(q.x, q.y);
  expect(await active(page)).toBe('단면 Y 1500');
  const c = await cam(page);
  expect(c.theta).toBeCloseTo(-Math.PI / 2, 6);
  expect(c.phi).toBe(0);
  await expect(page.getByTestId('viewcube')).toBeHidden();
  // 외곽선: 방 두 개가 뚫린 단면 = 바깥 둘레 24 m + 방 둘레 2 × 16.4 m
  const cut = await page.evaluate(() => {
    const l = (window as any).__openbim.app.sectionBox.outline.children[0];
    const a = l.geometry.attributes.instanceStart.data.array;
    let L = 0;
    for (let i = 0; i < a.length; i += 6) L += Math.hypot(a[i + 3] - a[i], a[i + 4] - a[i + 1], a[i + 5] - a[i + 2]);
    return L;
  });
  expect(cut).toBeCloseTo(24000 + 2 * 16400, 0);
  await page.screenshot({ path: 'test-results/section-view.png' });
  // 단면선 앞쪽(−Y)의 상자는 잘려서 고를 수 없다
  const p = await at(page, 1500, 0, 500);
  expect(await page.evaluate(([x, y]) => { const o = (window as any).__openbim; const id = o.app.modelView.pick({ clientX: x, clientY: y }); return id && o.store.query().get(id, 'element').recipe.kind; }, [p.x, p.y])).not.toBe('extrusion');
  // 레벨선: 높이 클릭 → 3300
  await expect(page.getByTestId('level-line-2층')).toContainText('+3000');
  await expect(page.getByTestId('level-line-레벨 1')).toContainText('±0');
  await page.getByTestId('level-z-note-2층').click();
  await page.keyboard.type('3300');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('level-line-2층')).toContainText('+3300');
  // 뒤집기 → 카메라가 반대로
  await page.getByTestId('prop-view-flip').click();
  expect((await cam(page)).theta).toBeCloseTo(Math.PI / 2, 6);
  await page.keyboard.press('Control+z');
  expect((await cam(page)).theta).toBeCloseTo(-Math.PI / 2, 6);
  // 실행 취소로 단면도가 사라지면 3D 뷰로
  await page.keyboard.press('Control+z'); // 레벨
  await page.keyboard.press('Control+z'); // 단면도 만들기
  expect(await section(page)).toBeUndefined();
  expect(await active(page)).toBe('3D 뷰');
  expect(await page.evaluate(() => (window as any).__openbim.app.sectionBox.enabled)).toBe(false);
});

test('단면 기호: 끌어서 옮기기·끝점·깊이, 뒤집기, 지우기', async ({ page }) => {
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    o.app.run({ command: 'extrusion.create', args: { levelId, profile: [[0, 0], [6000, 0], [6000, 4000], [0, 4000]], height: 3000 } });
    o.app.run({ command: 'view.create', args: { viewType: 'section', line: [[1000, 1000], [5000, 1000]], depth: 2000 } });
    o.app.select(null);
  });
  await page.getByTestId('browser-view-레벨 1').click();
  await dragTo(page, [3000, 1000], [3000, 1500]);
  let s = (await section(page))!;
  expect(s.line[0][1]).toBe(s.line[1][1]);
  expect(Math.abs(s.line[0][1] - 1500)).toBeLessThanOrEqual(20);
  const y = s.line[0][1];
  // 오른쪽 끝점: 가로 방향은 Ortho로 유지
  await dragTo(page, [s.line[1][0], y], [6500, y + 40]);
  s = (await section(page))!;
  expect(s.line[1][1]).toBe(y);
  expect(Math.abs(s.line[1][0] - 6500)).toBeLessThanOrEqual(20);
  // 깊이
  const mid = (s.line[0][0] + s.line[1][0]) / 2;
  await dragTo(page, [mid, y + 2000], [mid, y + 1000]);
  s = (await section(page))!;
  expect(Math.abs(s.depth - 1000)).toBeLessThanOrEqual(20);
  // 기호의 뒤집기
  await page.locator('.view-notes [data-part=flip]').click();
  const f = (await section(page))!;
  expect(f.line).toEqual([s.line[1], s.line[0]]);
  // 요소를 고르면 단면선 선택은 풀리고, 다시 골라 Delete
  await click(page, 500, 3600);
  await expect(page.locator('.view-notes g.on')).toHaveCount(0);
  await click(page, mid + 800, y);
  await page.keyboard.press('Delete');
  expect(await section(page)).toBeUndefined();
  expect(await page.evaluate(() => (window as any).__openbim.store.query().all('element').length)).toBe(1);
});

test('입면도: 기본 넷, 비스듬한 입면도 추가. 스케치를 시작하면 평면도로', async ({ page }) => {
  test.setTimeout(90_000);
  await model(page);
  for (const [name, theta] of [['정면도', -Math.PI / 2], ['배면도', Math.PI / 2], ['우측면도', 0]] as const) {
    await page.getByTestId(`browser-view-${name}`).click();
    expect((await cam(page)).theta).toBeCloseTo(theta, 6);
  }
  await page.getByTestId('browser-view-정면도').click();
  await expect(page.getByTestId('level-line-2층')).toBeVisible();
  await page.screenshot({ path: 'test-results/elevation.png' });
  // 단면선은 여기서 못 그림
  await rb(page, 'view-section');
  await expect(page.getByTestId('toast')).toContainText('평면도나 3D 뷰에서');
  // 입면도에서 인플레이스 익스트루전 → 평면도로 옮겨 그림
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  expect(await active(page)).toBe('레벨 1');
  await rb(page, 'cancel');
  await rb(page, 'ip-cancel');
  // 비스듬한 입면도: 만들면 바로 열린다
  await rb(page, 'view-elevation');
  await click(page, 0, -1000);
  await click(page, 3000, 2000);
  expect(await active(page)).toBe('입면도 135°');
  expect((await cam(page)).theta).toBeCloseTo(-Math.PI / 4, 6);
  await page.getByTestId('prop-view-angle').fill('90');
  await page.getByTestId('prop-view-angle').press('Enter');
  expect((await cam(page)).theta).toBeCloseTo(-Math.PI / 2, 6);
  await page.getByTestId('prop-view-delete').click();
  expect(await active(page)).toBe('3D 뷰');
});
