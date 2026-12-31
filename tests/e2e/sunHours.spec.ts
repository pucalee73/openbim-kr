// 일조시간 분석 (결정사항 2026-12-31 (4))
import { expect, test, type Page } from '@playwright/test';

/** 남향 건물 하나와, 그 남쪽 20 m에 탑 하나 */
async function scene(page: Page) {
  await page.goto('/');
  return page.evaluate(() => {
    const o = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const levelId = o.store.query().levels()[0].id;
    const box = (x0: number, y0: number, x1: number, y1: number, height: number) => go('extrusion.create', { levelId, profile: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], height }).elementId as string;
    const house = box(-10000, 0, 10000, 8000, 9000);
    const tower = box(-6000, -30000, 6000, -20000, 40000);
    o.app.setSelection([]);
    const v = o.viewport;
    v.view.theta = -Math.PI / 2 - 0.5; v.view.phi = 0.35;
    v.view.target.set(0, 0, 4000); v.view.halfHeight = 9000; v.updateCamera();
    return { house, tower };
  });
}
const at = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(([x, y, z]) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen(x, y, z); return { x: s.x + r.left, y: s.y + r.top }; }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number, z: number) => { const p = await at(page, x, y, z); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); };
const state = (page: Page) => page.evaluate(() => (window as any).__openbim.app.sunHours.state);

test('점: 찍으면 연속과 합계가 나오고, 가리는 것을 숨기면 저절로 다시 계산한다. 다시 클릭하면 지운다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { tower } = await scene(page);
  await page.getByTestId('view-sun-hours').click();
  await expect(page.getByTestId('sh-warn')).toContainText('서울로 계산');
  // 화면에서 탑이 앞을 가리므로 잠시 숨기고 찍는다
  await page.evaluate((id) => (window as any).__openbim.app.run({ command: 'view.edit', args: { viewId: (window as any).__openbim.app.activeView().id, hide: [id] } }), tower);
  await click(page, 3000, 0, 1500);
  await expect(page.getByTestId('sh-pin')).toHaveCount(1);
  let s = await state(page);
  expect(s.pins[0].n.map((v: number) => Math.round(v) + 0)).toEqual([0, -1, 0]);
  expect([s.pins[0].run, s.pins[0].sum]).toEqual([360, 480]);
  await page.waitForTimeout(100);
  await expect(page.getByTestId('sh-tip')).toBeVisible();
  // 탑을 다시 보이면 줄어든다
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).pins[0].sum).toBeLessThan(420);
  s = await state(page);
  expect(s.pins[0].run).toBeLessThan(300);
  await page.screenshot({ path: 'test-results/sun-hours-point.png' });
  // 표준시로 바꾸면 정오가 약 30분 늦어 값이 달라진다
  const before = s.pins[0].run;
  await page.getByTestId('sh-basis').selectOption('clock');
  await expect.poll(async () => (await state(page)).pins[0].run).not.toBe(before);
  await page.getByTestId('sh-copy').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('연속(분)');
  // 모델에는 남지 않는다. 껐다 켜도 점은 있다
  expect(await page.evaluate(() => (window as any).__openbim.store.undoLabel)).not.toContain('일조');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sh-box')).toBeHidden();
  await page.keyboard.press('s');
  await page.keyboard.press('u');
  await expect(page.getByTestId('sh-pin')).toHaveCount(1);
  await page.evaluate((id) => (window as any).__openbim.app.run({ command: 'elements.delete', args: { ids: [id] } }), tower);
  await click(page, 3000, 0, 1500);
  await expect(page.getByTestId('sh-pin')).toHaveCount(0);
});

test('면: 칸마다 색으로 보이고, 기준을 바꿔 보고, 다시 클릭하면 지운다. 창의 유리를 클릭하면 가운데에 찍힌다', async ({ page }) => {
  const { tower } = await scene(page);
  await page.keyboard.press('s');
  await page.keyboard.press('u');
  await page.getByTestId('sh-face').click();
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.theta = -Math.PI / 2 - 0.9; v.updateCamera(); });
  await click(page, -8000, 0, 8000);
  await expect.poll(async () => { const s = await state(page); return !s.working && s.maps[0]?.cells; }).toBe(40 * 18);
  const m = (await state(page)).maps[0];
  expect(Math.min(...m.values.map((v: number[]) => v[1]))).toBeLessThan(400);
  // 지도의 값은 1분마다 센 점의 값과 같다
  await page.getByTestId('sh-sum').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/sun-hours-face.png' });
  await page.getByTestId('sh-cell').selectOption('250');
  await expect.poll(async () => { const s = await state(page); return !s.working && s.maps[0]?.cells; }).toBe(80 * 36);
  await click(page, -8000, 0, 8000);
  await expect(page.getByTestId('sh-map')).toHaveCount(0);
  // 언어를 바꿔도 계산한 것은 그대로이고 문구만 바뀐다
  await page.getByTestId('lang-en').click();
  await expect(page.getByTestId('sh-note')).toContainText('2 hours or more in a row');
  await expect(page.getByTestId('sh-box')).not.toContainText(/[가-힣]/);
  await page.getByTestId('lang-ko').click();
  // 유리
  await page.evaluate((tower) => {
    const o = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const q = o.store.query();
    go('elements.delete', { ids: [tower, q.all('element')[0].id].filter((x, i, a) => a.indexOf(x) === i) });
    const typeId = q.all('type').find((t: any) => t.ifcClass === 'IfcWallType').id;
    const w = go('wall.create', { levelId: q.levels()[0].id, typeId, lines: [{ a: [6000, 0], b: [0, 0] }], height: 3000 });
    const fam = o.store.query().all('family').find((f: any) => f.category === 'window');
    go('opening.place', { typeId: o.store.query().familyTypes(fam.id)[0].id, hostId: w.elementIds[0], at: [3000, 0] });
    o.app.refresh();
    const v = o.viewport; v.view.theta = -Math.PI / 2; v.view.phi = 0.05; v.view.target.set(3000, 0, 1500); v.view.halfHeight = 1800; v.updateCamera();
  }, tower);
  await page.getByTestId('sh-point').click();
  const win = await page.evaluate(() => { const o = (window as any).__openbim; const el = o.store.query().all('element').find((e: any) => e.recipe.kind === 'family'); const b = o.app.modelView.boundsOf(el.id); return { x: (b.min.x + b.max.x) / 2, z: (b.min.z + b.max.z) / 2 }; });
  await click(page, win.x + 120, 0, win.z + 200);
  const p = (await state(page)).pins[0];
  expect(Math.abs(p.p[0] - win.x)).toBeLessThan(5);
  expect(p.n.map((v: number) => Math.round(v) + 0)).toEqual([0, -1, 0]);
  expect(p.sum).toBeGreaterThan(400); // 유리와 자기 벽에 가려지지 않는다
  await page.screenshot({ path: 'test-results/sun-hours-window.png' });
});
