import { expect, test, type Page } from '@playwright/test';

// 모서리 선 숨기기와, 3D 단면 상자에서 비치는 재료의 잘린 면 (콜리, 결정사항 2026-12-31)
/** 안이 빈 콘크리트 상자, 유리 덩어리 하나, 그 뒤의 빨간 덩어리. 단면 상자의 앞면(y 최소)이 유리와 콘크리트를 자른다 */
const scene = (page: Page) => page.evaluate(async () => {
  const o = (window as any).__openbim;
  const q = () => o.store.query();
  const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
  const levelId = q().levels()[0].id;
  const mat = (n: string) => q().materials().find((m: any) => m.name === n).id;
  const red = go('material.create', { name: '빨강', color: '#ff0000', cutWeight: 0.1 }).materialId;
  const rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const box = (x0: number, y0: number, x1: number, y1: number, material: string) => {
    const { elementId } = go('extrusion.create', { levelId, profile: rect(x0, y0, x1, y1), height: 2000 });
    go('elements.setMaterial', { ids: [elementId], materialId: material });
    return elementId;
  };
  const ids = { glass: box(0, 0, 2000, 1000, mat('유리')), solid: box(2500, 0, 4500, 1000, mat('콘크리트')), red: box(0, 2000, 2000, 2500, red) };
  await o.app.whenDrawn(60_000);
  o.app.setSelection([]);
  const v = o.app.activeView();
  go('view.edit', { viewId: v.id, sectionBox: { min: [-500, 500, -500], max: [5000, 3000, 2500] } });
  const vw = o.viewport;
  vw.view.theta = -Math.PI / 2; vw.view.phi = 0; vw.view.target.set(2250, 500, 1000); vw.view.halfHeight = 2000; vw.updateCamera();
  o.app.refresh();
  return ids;
});
/** 모델의 점이 보이는 자리의 색 */
const at = (page: Page, x: number, y: number, z: number) => page.evaluate(async ([x, y, z]) => {
  const { viewport: v } = (window as any).__openbim;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  v.renderer.render(v.scene, v.camera);
  const c = document.createElement('canvas');
  c.width = v.canvas.width; c.height = v.canvas.height;
  const g = c.getContext('2d')!;
  g.drawImage(v.canvas, 0, 0);
  const p = v.toScreen(x, y, z);
  const k = v.canvas.width / v.canvas.clientWidth;
  return [...g.getImageData(Math.round(p.x * k), Math.round(p.y * k), 1, 1).data].slice(0, 3);
}, [x, y, z] as const);
const drawn = (page: Page) => page.evaluate(() => {
  const { app } = (window as any).__openbim;
  const n = (d: any) => { d.flush(); return d.batches.reduce((s: number, b: any) => s + (b.edges.geometry.getAttribute('position')?.count ?? 0), 0); };
  return { edges: n(app.modelView.draw), cut: app.sectionBox.outline.visible as boolean };
});

test('단면 상자: 유리의 잘린 면은 비치고 콘크리트는 채워진다. 상자를 옮기고 투명도를 바꾸면 따라간다', async ({ page }) => {
  await page.goto('/');
  await scene(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/glass-cut.png' });
  const [r, g] = await at(page, 1000, 500, 1000);
  expect(r! - g!).toBeGreaterThan(40); // 뒤의 빨간 덩어리가 비친다
  const gray = await at(page, 3500, 500, 1000);
  expect(gray).toEqual([0x8d, 0x96, 0x9e]);
  // 유리가 없는 곳까지 칠하지 않는다
  const back = await at(page, 2250, 500, 1000);
  // 불투명하게 바꾸면 채워진다
  const set = (transparency: number) => page.evaluate((transparency) => { const o = (window as any).__openbim; o.app.run({ command: 'material.edit', args: { materialId: o.store.query().materials().find((m: any) => m.name === '유리').id, transparency } }); }, transparency);
  await set(0);
  await expect.poll(() => at(page, 1000, 500, 1000)).toEqual([0x8d, 0x96, 0x9e]);
  await set(70);
  // 면을 옮겨도 그 자리에: 단면 상자의 앞면이 유리를 벗어나면 채움도 없다
  await page.evaluate(() => { const s = (window as any).__openbim.app.sectionBox; const b = s.box.clone(); b.min.y = 1500; s.setBox(b); });
  const [r2, g2] = await at(page, 1000, 1500, 1000);
  expect(r2! - g2!).toBeGreaterThan(r! - g!);
  expect(await at(page, 3500, 1500, 1000)).toEqual(back);
});

test('모서리 선: 단추와 EL로 끄고 켠다. 뷰마다 저장되고, 고른 것의 선은 보이고, 평면도의 잘린 선은 남는다', async ({ page }) => {
  await page.goto('/');
  const ids = await scene(page);
  const all = await drawn(page);
  expect(all.edges).toBeGreaterThan(60);
  await page.getByTestId('view-edges').click();
  await expect(page.getByTestId('view-edges')).not.toHaveClass(/ on$/);
  expect(await drawn(page)).toEqual({ edges: 0, cut: false });
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/edges-off.png' });
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), ids.solid);
  expect((await drawn(page)).edges).toBe(24);
  await page.evaluate(() => (window as any).__openbim.app.setSelection([]));
  // 평면도는 따로
  await page.getByTestId('browser-view-레벨 1').click();
  expect((await drawn(page)).edges).toBe(all.edges);
  await page.keyboard.press('e');
  await page.keyboard.press('l');
  expect(await drawn(page)).toEqual({ edges: 0, cut: true });
  expect(await page.evaluate(() => (window as any).__openbim.app.sectionBox.outline.children.length)).toBeGreaterThan(0);
  await page.screenshot({ path: 'test-results/edges-off-plan.png' });
  await page.getByTestId('rb-undo').click();
  await expect(page.getByTestId('view-edges')).toHaveClass(/ on$/);
  await page.getByTestId('browser-view-3D 뷰').click();
  await expect(page.getByTestId('view-edges')).not.toHaveClass(/ on$/);
  await page.getByTestId('view-edges').click();
  expect(await drawn(page)).toEqual({ edges: all.edges, cut: true });
});

test('선 숨기기: 클릭한 선만 숨고, 다시 클릭하면 돌아온다. Tab은 이어진 선, 옮겨도 숨어 있고, 뷰마다 따로고, DWG에서도 빠진다', async ({ page }) => {
  await page.goto('/');
  const id = await page.evaluate(async () => {
    const o = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const levelId = o.store.query().levels()[0].id;
    const box = (x0: number, x1: number, h: number) => go('extrusion.create', { levelId, profile: [[x0, 0], [x1, 0], [x1, 1000], [x0, 1000]], height: h }).elementId;
    const a = box(0, 2000, 1000);
    box(-3000, 0, 600);
    o.app.setSelection([]);
    const v = o.viewport;
    v.view.target.set(0, 500, 500); v.view.halfHeight = 2500; v.updateCamera();
    return a as string;
  });
  const drawnOf = () => page.evaluate((id) => { const m = (window as any).__openbim.app.modelView; m.settleEdges(); const u = m.meshes.get(id); return ((u.userData.inkEdges ?? u.userData.shownEdges ?? u.children[0].geometry.attributes.position).count / 2) as number; }, id);
  const hover = async (x: number, y: number, z: number) => {
    const p = await page.evaluate(([x, y, z]) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen(x, y, z); return { x: s.x + r.left, y: s.y + r.top }; }, [x, y, z] as const);
    await page.mouse.move(p.x + 1, p.y);
    await page.mouse.move(p.x, p.y);
  };
  const click = async (x: number, y: number, z: number) => {
    await hover(x, y, z);
    await page.mouse.down();
    await page.mouse.up();
  };
  const saved = () => page.evaluate(() => (window as any).__openbim.app.activeView().hiddenLines?.length ?? 0);
  const all = await drawnOf();
  await page.getByTestId('view-hide-lines').click();
  await expect(page.getByTestId('view-hide-lines')).toHaveClass(/ on$/);
  await click(1000, 0, 1000); // 앞쪽 윗모서리
  expect(await saved()).toBe(1);
  expect(await drawnOf()).toBe(all - 1);
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/hide-lines-tool.png' });
  // 숨긴 선을 다시 클릭하면 돌아온다. 실행 취소도 된다
  await click(1000, 0, 1000);
  expect(await saved()).toBe(0);
  expect(await drawnOf()).toBe(all);
  await page.keyboard.press('Control+z');
  expect(await saved()).toBe(1);
  // Tab: 이어진 윗모서리 넷을 한꺼번에
  await click(1000, 0, 1000);
  await hover(1000, 0, 1000);
  await page.keyboard.press('Tab');
  await page.mouse.down();
  await page.mouse.up();
  expect(await saved()).toBe(4);
  expect(await drawnOf()).toBe(all - 4);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('view-hide-lines')).not.toHaveClass(/ on$/);
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/hide-lines.png' });
  // 옮겨도 그 선은 숨어 있고, 다른 뷰에는 그대로 보인다
  await page.evaluate((id) => (window as any).__openbim.app.run({ command: 'elements.move', args: { ids: [id], delta: [500, 0, 200] } }), id);
  expect(await drawnOf()).toBe(all - 4);
  await page.getByTestId('browser-view-정면도').click();
  expect(await drawnOf()).toBe(all);
  const lines = () => page.evaluate(() => { const a = (window as any).__openbim.app; return a.modelView.shownItems().reduce((n: number, x: any) => n + x.edges.length / 6, 0) as number; });
  const before = await lines();
  await page.keyboard.press('h');
  await page.keyboard.press('l');
  await click(1500, 0, 1200);
  expect(await lines()).toBeLessThan(before);
  await page.getByTestId('op-lines-all').click();
  expect(await lines()).toBe(before);
});
