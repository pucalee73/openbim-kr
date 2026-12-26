import { expect, test, type Page } from '@playwright/test';

// 재료의 기본색과 마감색: 재료 창에서 만들고, 유형의 레이어와 요소에 주고, 뷰마다 색/회색

/** 화면에 그리는 면의 색들 (#rrggbb) */
const colors = (page: Page) =>
  page.evaluate(() => {
    const { app, viewport: v } = (window as any).__openbim;
    v.renderer.render(v.scene, v.camera);
    const out = new Set<string>();
    for (const m of app.modelView.drawnMeshes()) {
      const [c, idx] = [m.geometry.getAttribute('color'), m.geometry.getIndex()];
      if (!c) continue;
      const hex = (x: number) => Math.round((x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, '0');
      for (let i = 0; i < idx.count; i++) { const k = idx.getX(i); out.add(`#${hex(c.getX(k))}${hex(c.getY(k))}${hex(c.getZ(k))}`); }
    }
    return [...out].sort();
  });
const setColor = (page: Page, id: string, value: string) => page.getByTestId(id).evaluate((el: HTMLInputElement, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, value);

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('마감색 만들기 → 벽 유형의 레이어 → 뷰마다 색과 회색, 색 고치기, 실행 취소', async ({ page }) => {
  await page.getByTestId('rb-materials').click();
  await page.getByTestId('mt-finish-add').click();
  await page.keyboard.type('외벽 백색');
  await page.keyboard.press('Enter');
  await setColor(page, 'mt-finish-color-외벽 백색', '#112233');
  await setColor(page, 'mt-color-콘크리트', '#445566');
  await page.getByTestId('mt-close').click();
  const typeId = await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    const q = store.query();
    const type = q.all('type').find((x: any) => x.name.startsWith('외벽'));
    app.run({ command: 'wall.create', args: { levelId: q.levels()[0].id, typeId: type.id, height: 3000, lines: [{ a: [0, 0], b: [4000, 0] }] } });
    app.setSelection([]);
    app.editLayers(type.id);
    return type.id;
  });
  // 재료를 바꾸면 그 레이어의 마감색은 처음으로
  await page.getByTestId('wt-finish-0').selectOption({ label: '외벽 백색' });
  await page.getByTestId('wt-material-0').selectOption({ label: '일반석재' });
  await expect(page.getByTestId('wt-finish-0')).toHaveValue('');
  await page.getByTestId('wt-finish-0').selectOption({ label: '외벽 백색' });
  await expect(page.getByTestId('wt-finish-1')).toBeDisabled(); // 빈 자리
  await page.screenshot({ path: 'test-results/finish-walltype.png' });
  await page.getByTestId('wt-ok').click();
  await expect(page.getByTestId('view-colored')).toHaveClass(/on/);
  const seen = await colors(page);
  expect(seen).toContain('#112233');
  expect(seen).toContain('#445566');
  expect(seen).not.toContain('#d6d6d6');
  // 색을 고치면 바로
  await page.evaluate(() => { const { app, store } = (window as any).__openbim; app.run({ command: 'finish.edit', args: { finishId: store.query().finishes()[0].id, color: '#778899' } }); });
  expect(await colors(page)).toContain('#778899');
  await page.evaluate(() => (window as any).__openbim.app.undo());
  expect(await colors(page)).toContain('#112233');
  // 3D는 끄고 입면은 켠다
  await page.getByTestId('view-colored').click();
  expect(await colors(page)).toEqual(['#d6d6d6']);
  await page.getByTestId('browser-view-정면도').click();
  await expect(page.getByTestId('view-colored')).not.toHaveClass(/on/);
  await page.getByTestId('view-colored').click();
  expect(await colors(page)).toContain('#112233');
  await page.getByTestId('browser-view-3D 뷰').click();
  expect(await colors(page)).toEqual(['#d6d6d6']);
  expect(typeId).toBeTruthy();
});

test('요소의 마감색: 속성창에서 주고, 재료를 바꾸면 지웠다고 알린다. 쓰는 마감색은 지울 수 없다', async ({ page }) => {
  await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    app.run({ command: 'finish.create', args: { name: '남색', color: '#223355' } });
    const id = app.run({ command: 'extrusion.create', args: { levelId: store.query().levels()[0].id, profile: [[0, 0], [1000, 0], [1000, 500], [0, 500]], height: 1000 } }).result.elementId;
    app.setSelection([id]);
  });
  await page.getByTestId('prop-material').selectOption({ label: '목재' });
  await page.getByTestId('prop-finish').selectOption({ label: '남색' });
  await page.getByTestId('rb-materials').click();
  await expect(page.getByTestId('mt-finish-delete-남색')).toBeDisabled();
  await page.getByTestId('mt-close').click();
  await page.evaluate(() => (window as any).__openbim.app.setSelection([]));
  expect(await colors(page)).toEqual(['#223355']);
  await page.evaluate(() => { const { app, store } = (window as any).__openbim; app.setSelection([store.query().all('element')[0].id]); });
  await page.getByTestId('prop-material').selectOption({ label: '철재' });
  await expect(page.getByTestId('toast')).toContainText('마감색을 지웠습니다');
  await expect(page.getByTestId('prop-finish')).toHaveValue('');
});
