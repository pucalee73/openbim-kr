// 잘린 면의 재료 해치 (결정사항 2027-01-02 (5))
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** 외벽(벽돌·단열재·콘크리트) 하나와 바닥. 평면도를 1:10으로 */
async function scene(page: Page) {
  await page.goto('/');
  return page.evaluate(() => {
    const o = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const q = o.store.query();
    const levelId = q.levels()[0].id;
    const type = (c: string) => q.all('type').find((t: any) => t.ifcClass === c).id;
    go('wall.create', { levelId, typeId: type('IfcWallType'), height: 2600, lines: [{ a: [0, 3000], b: [2000, 3000] }] }); // 좌표축과 겹치지 않게
    go('floor.create', { levelId, typeId: type('IfcSlabType'), profiles: [{ profile: [[0, 0], [2000, 0], [2000, 2000], [0, 2000]] }] });
    o.app.setGrid({ ...o.app.grid, on3d: false, on2d: false });
    const plan = q.all('view').find((v: any) => v.viewType === 'plan').id;
    o.app.openView(plan);
    go('view.edit', { viewId: plan, scale: 10 });
    const v = o.viewport;
    const ys = o.app.sectionBox.cutAreas.flatMap((a: any) => a.segs.filter((_: number, i: number) => i % 3 === 1));
    v.view.halfHeight = 300; v.view.target.set(1000, (Math.min(...ys) + Math.max(...ys)) / 2, 0); v.updateCamera();
    return { plan };
  });
}
/** 평면의 네모(mm) 안의 픽셀들: 가장 어두운 밝기, 평균, 흰 픽셀의 비율 */
async function look(page: Page, x0: number, y0: number, x1: number, y1: number) {
  await page.mouse.move(5, 5);
  await page.waitForTimeout(250);
  const [a, b] = await page.evaluate(([x0, y0, x1, y1]) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const f = (x: number, y: number) => { const p = v.toScreen(x, y, 1200); return [r.left + p.x, r.top + p.y]; }; return [f(x0!, y1!), f(x1!, y0!)]; }, [x0, y0, x1, y1]) as [number[], number[]];
  const png = (await page.screenshot({ clip: { x: a[0]!, y: a[1]!, width: b[0]! - a[0]!, height: b[1]! - a[1]! } })).toString('base64');
  return page.evaluate(async (s) => {
    const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode();
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d')!; g.drawImage(i, 0, 0);
    const d = g.getImageData(0, 0, i.width, i.height).data; const l = Array.from({ length: d.length / 4 }, (_, k) => d[k * 4 + 1]!);
    return { min: Math.min(...l), max: Math.max(...l), mean: l.reduce((n, x) => n + x, 0) / l.length, white: l.filter((x) => x > 250).length / l.length };
  }, png);
}
/** 재료마다 잘린 자리 (절단선의 범위에서) */
const spans = (page: Page) => page.evaluate(() => {
  const o = (window as any).__openbim;
  return Object.fromEntries(o.app.sectionBox.cutAreas.flatMap((a: any) => { const ys = a.segs.filter((_: number, i: number) => i % 3 === 1); return ys.length ? [[o.store.query().get(a.material, 'material')?.name, [Math.min(...ys), Math.max(...ys)]]] : []; })) as Record<string, [number, number]>;
});

test('잘린 면이 재료마다의 무늬로 채워진다. 단추로 끄면 회색', async ({ page }) => {
  const { plan } = await scene(page);
  const at = await spans(page);
  const of = (n: string) => look(page, 900, at[n]![0] + 6, 1100, at[n]![1] - 6);
  const concrete = await of('콘크리트');
  expect(Math.abs(concrete.min - 128)).toBeLessThan(3); // 50% 회색으로 고르게
  expect(concrete.max - concrete.min).toBeLessThan(3);
  const brick = await of('벽돌');
  expect(brick.white).toBeGreaterThan(0.5); // 흰 바탕에 선
  expect(brick.min).toBeLessThan(120);
  const insulation = await of('단열재');
  expect(insulation.white).toBeGreaterThan(0.3);
  expect(insulation.min).toBeGreaterThan(brick.min + 40); // 단열재의 선은 옅다
  await page.screenshot({ path: 'test-results/hatch.png' });
  // 멀리서 봐도 물결무늬 없이 고르다
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.halfHeight = 2500; v.updateCamera(); });
  const far = await look(page, 900, at['단열재']![0] + 30, 1100, at['단열재']![1] - 30); // 켜의 경계선은 빼고
  expect(far.max - far.min).toBeLessThan(40);
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.halfHeight = 300; v.updateCamera(); });
  const button = page.getByTestId('view-hatch');
  await expect(button).toHaveClass(/ on$/);
  await button.click();
  await expect(button).not.toHaveClass(/ on$/);
  const gray = await of('벽돌');
  expect(gray.white).toBe(0);
  expect(gray.max - gray.min).toBeLessThan(3);
  expect(await page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'view').hideHatch, plan)).toBe(true);
  await page.keyboard.press('Control+z');
  expect((await of('벽돌')).white).toBeGreaterThan(0.5);
  // 3D 뷰에는 잘린 면의 무늬가 없다
  await page.evaluate(() => { const o = (window as any).__openbim; o.app.openView(o.store.query().all('view').find((v: any) => v.viewType === '3d').id); });
  await expect(button).toBeDisabled();
});

test('축척을 바꾸면 종이에서의 간격이 그대로이도록 모형에서 넓어진다', async ({ page }) => {
  const { plan } = await scene(page);
  const at = await spans(page);
  const brick = () => look(page, 900, at['벽돌']![0] + 6, 1100, at['벽돌']![1] - 6);
  const fine = await brick();
  await page.evaluate((viewId) => (window as any).__openbim.app.run({ command: 'view.edit', args: { viewId, scale: 20 } }), plan);
  const coarse = await brick();
  // 줄의 수가 절반이므로 어두운 픽셀도 절반쯤
  expect((1 - coarse.white) / (1 - fine.white)).toBeGreaterThan(0.35);
  expect((1 - coarse.white) / (1 - fine.white)).toBeLessThan(0.65);
});

test('재료 창에서 무늬와 간격, 색을 바꾼다', async ({ page }) => {
  await scene(page);
  const at = await spans(page);
  await page.getByTestId('rb-materials').click();
  await expect(page.getByTestId('mt-hatch-벽돌')).toHaveValue('diagonal');
  await expect(page.getByTestId('mt-hatch-size-벽돌')).toHaveValue('0.79');
  await expect(page.getByTestId('mt-hatch-size-콘크리트')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/hatch-dialog.png' });
  await page.getByTestId('mt-hatch-벽돌').selectOption('solid');
  await page.getByTestId('mt-hatch-color-벽돌').fill('#303030');
  await page.getByTestId('mt-hatch-color-벽돌').dispatchEvent('change');
  await page.getByTestId('mt-close').click();
  const b = await look(page, 900, at['벽돌']![0] + 6, 1100, at['벽돌']![1] - 6);
  expect(Math.abs(b.mean - 0x30)).toBeLessThan(3);
});

test('DXF에 진짜 해치로 나간다. 끄면 나가지 않는다', async ({ page }) => {
  const { plan } = await scene(page);
  const save = async () => {
    await page.getByTestId('rb-export').click();
    await page.getByTestId('export-format').selectOption('dxf2010');
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-save').click()]);
    return readFileSync((await d.path())!, 'utf8').replace(/\r/g, '');
  };
  const text = await save();
  expect(text.split('\nHATCH\n').length - 1).toBeGreaterThanOrEqual(3);
  expect(text).toContain('BIMBLY_DIAGONAL');
  expect(text).toContain('해치-벽돌');
  await page.evaluate((viewId) => (window as any).__openbim.app.run({ command: 'view.edit', args: { viewId, hideHatch: true } }), plan);
  expect(await save()).not.toContain('\nHATCH\n');
});
