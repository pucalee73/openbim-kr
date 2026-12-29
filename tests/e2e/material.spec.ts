import { expect, test, type Page } from '@playwright/test';

// 재료: 재료마다의 절단선 굵기, 재료 창, 속성창의 자동 재료

const run = (page: Page, command: string, args: object) =>
  page.evaluate(([command, args]) => {
    const r = (window as any).__openbim.app.run({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  }, [command, args] as const);
/** 화면 절단선: 굵기(px) → 총 길이(mm) */
const cuts = (page: Page) =>
  page.evaluate(() => (window as any).__openbim.app.sectionBox.outline.children.map((l: any) => {
    const a = l.geometry.attributes.instanceStart.data.array;
    let L = 0;
    for (let i = 0; i < a.length; i += 6) L += Math.hypot(a[i + 3] - a[i], a[i + 4] - a[i + 1], a[i + 5] - a[i + 2]);
    return [Math.round(l.material.linewidth * 100) / 100, Math.round(L)];
  }) as [number, number][]);
const setupWall = (page: Page) =>
  page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    const q = store.query();
    const typeId = q.all('type').find((x: any) => x.name.startsWith('외벽')).id;
    return app.run({ command: 'wall.create', args: { levelId: q.levels()[0].id, typeId, lines: [{ a: [0, 0], b: [4000, 0] }] } }).result.elementIds[0] as string;
  });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await page.getByTestId('browser-view-레벨 1').click();
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('평면도 절단선: 콘크리트 0.25, 벽돌 0.15, 단열재·석고보드 0.1. 굵기를 바꾸면 바로', async ({ page }) => {
  await setupWall(page);
  const around = (t: number) => 2 * (4000 + t);
  const thin = around(100) + 2 * around(9.5);
  expect(await cuts(page)).toEqual([[1, thin], [1.5, around(90)], [2.5, around(200)]]);
  await page.getByTestId('rb-materials').click();
  await page.getByTestId('mt-weight-벽돌').fill('0.3');
  await page.keyboard.press('Enter');
  expect(await cuts(page)).toEqual([[1, thin], [2.5, around(200)], [3, around(90)]]);
  // 구분의 기본 재료이거나 쓰는 재료는 지울 수 없다
  await expect(page.getByTestId('mt-delete-벽돌')).toBeDisabled();
  await page.getByTestId('mt-add').click();
  await page.keyboard.type('원목');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('mt-delete-원목')).toBeEnabled();
  await page.getByTestId('mt-default-interior').selectOption({ label: '원목' });
  await expect(page.getByTestId('mt-delete-원목')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('material-dialog')).toHaveCount(0);
  await page.keyboard.press('Control+z'); // 바꿀 때마다 한 단계
  expect(await page.evaluate(() => { const q = (window as any).__openbim.store.query(); return q.get(q.project().defaultMaterials.interior, 'material').name; })).toBe('석고보드');
});

test('속성창: 구분을 고르면 재료가 자동으로, 직접 고르면 그대로', async ({ page }) => {
  const id = await page.evaluate(() => (window as any).__openbim.store.query().levels()[0].id).then((levelId) => run(page, 'extrusion.create', { levelId, profile: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]], height: 3000 })).then((r) => r.elementId);
  await page.evaluate((id) => (window as any).__openbim.app.select(id), id);
  const sel = page.getByTestId('prop-material');
  const shown = () => sel.evaluate((e: HTMLSelectElement) => e.selectedOptions[0]!.text);
  expect(await shown()).toBe('없음');
  await page.getByTestId('prop-part').selectOption('structure');
  expect(await shown()).toBe('자동 (콘크리트)');
  expect((await cuts(page)).map((c) => c[0])).toEqual([2.5]);
  await page.getByTestId('prop-part').selectOption('exterior');
  expect(await shown()).toBe('자동 (일반석재)');
  await sel.selectOption({ label: '벽돌' });
  await page.getByTestId('prop-part').selectOption('interior');
  expect(await shown()).toBe('벽돌');
});

test('유형 편집: 층의 구분을 바꾸면 자동 재료가 따라 바뀌고, 재료 목록을 열었다 돌아온다', async ({ page }) => {
  const id = await setupWall(page);
  await page.evaluate((id) => (window as any).__openbim.app.select(id), id);
  await expect(page.getByTestId('prop-volume-exterior')).toContainText('벽돌');
  await expect(page.getByTestId('prop-volume-exterior-단열재')).toContainText('1.2000');
  await page.getByTestId('wall-edit-type').click();
  await page.getByTestId('wt-add').click();
  const last = page.getByTestId('wt-material-7');
  const shown = () => last.evaluate((e: HTMLSelectElement) => e.selectedOptions[0]!.text);
  expect(await shown()).toBe('자동 (석고보드)');
  await page.getByTestId('wt-part-7').selectOption('structure');
  expect(await shown()).toBe('자동 (콘크리트)');
  await page.getByTestId('wt-materials').click();
  await page.getByTestId('mt-add').click();
  await page.keyboard.type('타일');
  await page.keyboard.press('Escape'); // 위의 창만 닫힌다
  await expect(page.getByTestId('material-dialog')).toHaveCount(0);
  await expect(page.getByTestId('wall-type-dialog')).toBeVisible();
  await page.getByTestId('wt-part-7').selectOption('interior');
  await last.selectOption({ label: '타일' });
  await page.getByTestId('wt-ok').click();
  await expect(page.getByTestId('prop-volume-interior-타일')).toContainText('0.1200');
});

test('모델 인플레이스: 솔리드마다 재료, 단면도 절단선도 재료별', async ({ page }) => {
  const id = await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    const r = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    return app.run({ command: 'inPlace.create', args: { levelId: store.query().levels()[0].id, part: 'structure', forms: [{ profile: r(0, 0, 4000, 200), end: 3000 }, { profile: r(0, -100, 4000, 0), end: 3000, part: 'exterior' }] } }).result.elementId;
  });
  const ready = () => page.waitForFunction(() => !(window as any).__openbim.app.modelView.busy, null, { timeout: 60_000 });
  await ready();
  expect(await cuts(page)).toEqual([[1.5, 8200], [2.5, 8400]]);
  await page.evaluate((id) => (window as any).__openbim.app.enterInPlace(id), id);
  await page.evaluate(() => { const { app } = (window as any).__openbim; app.inPlace.select(app.inPlace.forms[1].id); app.refresh(); });
  const sel = page.getByTestId('prop-form-material');
  expect(await sel.evaluate((e: HTMLSelectElement) => e.selectedOptions[0]!.text)).toBe('자동 (일반석재)');
  await sel.selectOption({ label: '단열재' });
  await page.getByTestId('rb-ip-finish').click();
  await ready();
  expect(await cuts(page)).toEqual([[1, 8200], [2.5, 8400]]);
  await page.evaluate(() => { const { app } = (window as any).__openbim; const r = app.run({ command: 'view.create', args: { viewType: 'section', line: [[2000, -1000], [2000, 1000]], depth: 5000 } }); app.openView(r.result.viewId); });
  expect(await cuts(page)).toEqual([[1, 6200], [2.5, 6400]]);
});

test('모델 인플레이스를 편집하는 동안에도 재료를 고르면 바로 그 색과 투명도로 보인다', async ({ page }) => {
  await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    app.openView(store.query().views().find((v: any) => v.viewType === '3d').id);
    const r = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const { elementId } = app.run({ command: 'inPlace.create', args: { levelId: store.query().levels()[0].id, part: 'structure', forms: [{ profile: r(0, 0, 4000, 200), end: 3000 }, { profile: r(0, -100, 4000, 0), end: 3000, part: 'exterior' }] } }).result;
    app.enterInPlace(elementId);
    app.inPlace.select(app.inPlace.forms[1].id);
    app.refresh();
  });
  /** 화면에 칠한 것: 재료 이름 → 색과 불투명도 */
  const painted = () => page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    const m = app.inPlace.resultMesh();
    return m && Object.fromEntries(m.geometry.userData.cuts.map((c: any, i: number) => [store.query().get(c.material, 'material').name, [`#${m.material[i].color.getHexString()}`, m.material[i].opacity]]));
  });
  const colorOf = (name: string) => page.evaluate((name) => {
    const x = (window as any).__openbim.store.query().all('material').find((m: any) => m.name === name);
    return [x.color.toLowerCase(), 1 - (x.transparency ?? 0) / 100];
  }, name);
  const [concrete, stone, wool, glass] = [await colorOf('콘크리트'), await colorOf('일반석재'), await colorOf('단열재'), await colorOf('유리')];
  await expect.poll(painted, { timeout: 60_000 }).toEqual({ 콘크리트: concrete, 일반석재: stone });
  // [모델 완료] 없이 바로
  const sel = page.getByTestId('prop-form-material');
  await sel.selectOption({ label: '단열재' });
  await expect.poll(painted).toEqual({ 콘크리트: concrete, 단열재: wool });
  await sel.selectOption({ label: '유리' });
  await expect.poll(painted).toEqual({ 콘크리트: concrete, 유리: glass });
  expect(glass[1]).toBeLessThan(1);
  // 실행 취소도, 뷰의 [재료 색]을 끄는 것도 따라간다
  await page.keyboard.press('Control+z');
  await expect.poll(painted).toEqual({ 콘크리트: concrete, 단열재: wool });
  await page.getByTestId('view-colored').click();
  await expect.poll(async () => new Set(Object.values((await painted())!).map((x: any) => x[0])).size).toBe(1);
  await page.getByTestId('view-colored').click();
  await expect.poll(painted).toEqual({ 콘크리트: concrete, 단열재: wool });
  // 단면 상자를 켜도 색이 남고 잘린다
  await page.getByTestId('rb-ip-sectionBox').click();
  await expect.poll(painted).toEqual({ 콘크리트: concrete, 단열재: wool });
  expect(await page.evaluate(() => (window as any).__openbim.app.inPlace.resultMesh().material.every((m: any) => m.clippingPlanes?.length === 6))).toBe(true);
});
