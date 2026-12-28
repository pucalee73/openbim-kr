import { expect, test, type Page } from '@playwright/test';

// 단면 상자(작업 11): 켜기·끄기, 상자 밖은 잘려 클릭되지 않음, 면 그립으로 크기 조정, 잘린 면 채움(스텐실 캡)

const typeValue = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
const box = (page: Page) =>
  page.evaluate(() => {
    const b = (window as any).__openbim.app.sectionBox.box;
    return [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((v: number) => Math.round(v));
  }) as Promise<[number, number, number, number, number, number]>;
const screen = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(
    ([x, y, z]) => {
      const v = (window as any).__openbim.viewport;
      const r = v.canvas.getBoundingClientRect();
      const q = v.toScreen(x, y, z);
      return { x: r.left + q.x, y: r.top + q.y };
    },
    [x, y, z],
  );
/** 화면 한 점의 색 (r,g,b) */
const pixel = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([x, y]) => {
      const v = (window as any).__openbim.viewport;
      v.renderer.render(v.scene, v.camera);
      const gl = v.renderer.getContext() as WebGLRenderingContext;
      const r = v.canvas.getBoundingClientRect();
      const dpr = v.renderer.getPixelRatio();
      const out = new Uint8Array(4);
      gl.readPixels(Math.round((x! - r.left) * dpr), Math.round((r.bottom - y!) * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return [out[0], out[1], out[2]];
    },
    [x, y],
  );

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  // 상자 둘: A(0~4000, 0~3000, 높이 3000), B(6000~8000, 0~2000, 높이 1500)
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    const rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    o.app.run({ command: 'extrusion.create', args: { levelId, profile: rect(0, 0, 4000, 3000), height: 3000, name: 'A' } });
    o.app.run({ command: 'extrusion.create', args: { levelId, profile: rect(6000, 0, 8000, 2000), height: 1500, name: 'B' } });
    o.app.select(null);
  });
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('켜기(모델에 맞춤) → 윗면 그립으로 내려 자르기 → 잘린 면이 회색으로 채워짐 → 상자 밖 요소는 클릭 안 됨 → 끄기', async ({ page }) => {
  await page.getByTestId('rb-sectionBox').click();
  await expect(page.getByTestId('rb-sectionBox')).toHaveClass(/on/);
  const [x0, , z0, x1, , z1] = await box(page);
  expect(x0).toBeLessThan(0);
  expect(x1).toBeGreaterThan(8000);
  expect(z0).toBeLessThan(0);
  expect(z1).toBeGreaterThan(3000);
  // 켜면 상자가 골라져 그립이 보인다
  await expect(page.getByTestId('sbox-top')).toBeVisible();
  await expect(page.getByTestId('prop-sbox-size')).toBeVisible();
  // 윗면을 1000까지 내리면 A는 잘려 단면(회색 캡)이 보이고 B(1500)도 잘림 — 그립은 3D 보기에서
  await page.getByTestId('sbox-top').click();
  await typeValue(page, String(1000 - z1));
  expect((await box(page))[5]).toBe(1000);
  // 오른쪽 면을 5000으로 당기면 B가 상자 밖
  await page.getByTestId('sbox-1').click();
  await typeValue(page, String(5000 - x1));
  expect((await box(page))[3]).toBe(5000);
  // 위에서 내려다보기
  await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 2;
    v.view.phi = Math.PI / 2 - 1e-4;
    v.view.target.set(4000, 1500, 0);
    v.view.halfHeight = 5000;
    v.updateCamera();
  });
  const a = await screen(page, 2000, 1500, 1000);
  const [r, g, b] = await pixel(page, a.x, a.y);
  // 캡 색 #8d969e (모델 면 #d6d6d6보다 어둡고 푸르스름)
  expect(Math.abs(r! - 0x8d)).toBeLessThan(12);
  expect(Math.abs(g! - 0x96)).toBeLessThan(12);
  expect(Math.abs(b! - 0x9e)).toBeLessThan(12);
  await page.screenshot({ path: 'test-results/section-box-top.png' });
  // B를 클릭해도 선택되지 않음
  const bp = await screen(page, 7000, 1000, 1000);
  await page.mouse.click(bp.x, bp.y);
  expect(await page.evaluate(() => (window as any).__openbim.app.selection.length)).toBe(0);
  // A는 클릭됨 → 요소 그립이 상자 그립 대신
  await page.mouse.click(a.x, a.y);
  expect(await page.evaluate(() => (window as any).__openbim.app.selection.length)).toBe(1);
  await expect(page.getByTestId('sbox-top')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // 3D 보기 스크린샷
  await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 3;
    v.view.phi = Math.PI / 3.5;
    v.updateCamera();
  });
  await page.screenshot({ path: 'test-results/section-box-3d.png' });
  // 끄기(BX): 다시 B를 클릭할 수 있음
  await page.keyboard.type('BX');
  await expect(page.getByTestId('rb-sectionBox')).not.toHaveClass(/on/);
  await expect(page.getByTestId('sbox-top')).toHaveCount(0);
  await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 2;
    v.view.phi = Math.PI / 2 - 1e-4;
    v.updateCamera();
  });
  const bp2 = await screen(page, 7000, 1000, 1500);
  await page.mouse.click(bp2.x, bp2.y);
  expect(await page.evaluate(() => (window as any).__openbim.app.selection.length)).toBe(1);
  // 단면 상자는 3D 뷰의 속성 — 바꿀 때마다 실행 취소 한 단계 (12-21 (5))
  expect(await page.evaluate(() => (window as any).__openbim.store.undoLabel)).toBe('뷰 편집');
  // 다시 켜면 마지막 상자 그대로
  await page.keyboard.press('Escape');
  await page.getByTestId('rb-sectionBox').click();
  expect((await box(page))[5]).toBe(1000);
  // 실행 취소: 켜기 전(꺼짐) → 다시 실행: 켜짐
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('rb-sectionBox')).not.toHaveClass(/on/);
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('rb-sectionBox')).toHaveClass(/on/);
});

test('인플레이스 편집 중에도 단면 상자 (보이드가 뚫린 안쪽 확인)', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('rb-inPlace').click();
  await page.getByTestId('rb-ip-solid').click();
  await typeValue(page, '10000,0');
  await typeValue(page, '3000,3000');
  await page.getByTestId('rb-finish').click();
  await page.getByTestId('rb-ip-void').click();
  await page.getByTestId('rb-tool-circle').click();
  await typeValue(page, '11500,1500');
  await typeValue(page, '600');
  await page.getByTestId('rb-finish').click();
  await expect(page.getByTestId('prop-ip-volume')).toContainText('m³', { timeout: 60_000 });
  await page.getByTestId('rb-ip-sectionBox').click();
  await expect(page.getByTestId('rb-ip-sectionBox')).toHaveClass(/on/);
  expect((await box(page))[3]).toBeGreaterThan(13000); // 편집 중 형상까지 감쌈
  await expect(page.getByTestId('sbox-top')).toBeVisible(); // 켜면 상자가 골라져 있음
  await page.keyboard.press('Escape');
  // 형상을 고르면 상자 그립은 숨고 형상 그립
  await page.evaluate(() => {
    const a = (window as any).__openbim.app;
    a.inPlace.select(a.inPlace.forms[0].id);
    a.refresh();
  });
  await expect(page.getByTestId('sbox-top')).toHaveCount(0);
  await expect(page.getByTestId('grip-top')).toBeVisible();
});

test('단면 상자 고르기: 테두리에 올리면 연한 강조, 클릭하면 진한 강조 + 그립 + 속성, Esc·빈 곳 클릭으로 놓기, 숫자로 범위', async ({ page }) => {
  const hl = () =>
    page.evaluate(() => {
      const sb = (window as any).__openbim.app.sectionBox;
      return { hovered: sb.hovered, selected: sb.selected, widths: sb.hl.children.map((c: any) => c.material.linewidth).sort((a: number, b: number) => a - b) };
    });
  await page.getByTestId('rb-sectionBox').click();
  await page.keyboard.press('Escape');
  expect(await hl()).toEqual({ hovered: false, selected: false, widths: [] });
  await expect(page.getByTestId('sbox-top')).toHaveCount(0);
  // 아래 테두리(앞쪽 가로 모서리) 가운데
  const [x0, y0, z0, x1] = await box(page);
  const mid = await screen(page, (x0 + x1) / 2, y0, z0);
  await page.mouse.move(mid.x, mid.y + 3);
  expect(await hl()).toEqual({ hovered: true, selected: false, widths: [1, 4] });
  await page.mouse.click(mid.x, mid.y + 3);
  expect((await hl()).selected).toBe(true);
  expect((await hl()).widths).toEqual([1.5, 5]); // 고르면 진한 강조
  await expect(page.getByTestId('sbox-top')).toBeVisible();
  await expect(page.getByTestId('status-hint')).toContainText('단면 상자 선택됨');
  // 속성창 숫자: 최대 Z = 1200
  const zmax = page.getByTestId('prop-sbox-maxz');
  await zmax.fill('1200');
  await zmax.press('Enter');
  expect((await box(page))[5]).toBe(1200);
  // Esc → 놓기
  await page.keyboard.press('Escape');
  expect((await hl()).selected).toBe(false);
  await expect(page.getByTestId('sbox-top')).toHaveCount(0);
  // 다시 고른 뒤 빈 곳 클릭 → 놓기
  await page.mouse.click(mid.x, mid.y + 3);
  expect((await hl()).selected).toBe(true);
  await page.mouse.move(5, 5);
  const far = await page.getByTestId('viewport').boundingBox();
  await page.mouse.click(far!.x + far!.width - 40, far!.y + far!.height - 40);
  expect((await hl()).selected).toBe(false);
  // [모델에 맞춤]·[끄기]
  await page.mouse.click(mid.x, mid.y + 3);
  await page.getByTestId('sbox-fit').click();
  expect((await box(page))[5]).toBeGreaterThan(3000);
  await page.getByTestId('sbox-off').click();
  await expect(page.getByTestId('rb-sectionBox')).not.toHaveClass(/on/);
});
