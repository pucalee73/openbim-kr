// 재료의 표면 무늬와 줄눈 맞추기 (결정사항 2027-01-01 (2))
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { parseDxf } from '../../src/underlay/dxf';

/** 벽돌 외벽 하나: 바깥 면이 -Y를 본다. 벽돌의 왼쪽 끝 x0, 오른쪽 끝 x1, 겉면 y */
async function scene(page: Page) {
  await page.goto('/');
  return page.evaluate(() => {
    const o = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const q = o.store.query();
    const levelId = q.levels()[0].id;
    const typeId = q.all('type').find((t: any) => t.ifcClass === 'IfcWallType').id;
    const [wall] = go('wall.create', { levelId, typeId, height: 2000, lines: [{ a: [3000, 0], b: [0, 0] }] }).elementIds;
    const [upper] = go('wall.create', { levelId, typeId, height: 1000, baseOffset: 2000, lines: [{ a: [3000, 0], b: [0, 0] }] }).elementIds;
    o.app.setSelection([]);
    o.app.setGrid({ ...o.app.grid, on3d: false, on2d: false });
    const front = o.store.query().all('view').find((v: any) => v.viewType === 'elevation' && v.angle === 90);
    o.app.openView(front.id);
    const b = o.app.modelView.bounds();
    const v = o.viewport;
    v.view.halfHeight = 300; v.view.target.set(b.min.x + 350, b.min.y, 200); v.updateCamera();
    return { wall, upper, x0: b.min.x as number, x1: b.max.x as number, y: b.min.y as number, typeId };
  });
}
const at = (page: Page, x: number, y: number, z: number) => page.evaluate(([x, y, z]) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const p = v.toScreen(x, y, z); return [r.left + p.x, r.top + p.y] as [number, number]; }, [x, y, z] as const);
/** 그 점이 그려진 밝기. 화면을 캡처해서 본다 */
async function shade(page: Page, x: number, y: number, z: number) {
  const [px, py] = await at(page, x, y, z);
  const png = (await page.screenshot({ clip: { x: Math.floor(px), y: Math.floor(py), width: 1, height: 1 } })).toString('base64');
  return page.evaluate(async (b) => { const i = new Image(); i.src = `data:image/png;base64,${b}`; await i.decode(); const c = document.createElement('canvas'); const g = c.getContext('2d')!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, 1, 1).data[1]!; }, png);
}
const anchors = (page: Page, id: string) => page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'element').surfaceAnchors ?? null, id);
const undo = (page: Page) => page.keyboard.press('Control+z');

test('벽돌 재료에는 줄눈이 보이고, 맞춘 자리로 옮겨 간다. 위아래로 이어진 벽도 함께', async ({ page }) => {
  const { wall, upper, x0, y } = await scene(page);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  const brick = await shade(page, 100, y, 167 - 5 - 28); // 둘째 단의 가운데쯤
  expect(await shade(page, 100, y, 67 * 2 - 5)).toBeLessThan(brick - 30); // 가로 줄눈: 높이 0에서 67마다
  // 요소를 고르면 속성창에 단추가 있다
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), wall);
  await expect(page.getByTestId('prop-joints-reset')).toBeDisabled();
  await page.getByTestId('prop-joints').click();
  // 첫 단의 세로 줄눈(가운데 x = 195)을 벽의 왼쪽 끝에
  const j = await at(page, 195, y, 95 - 67);
  await page.mouse.move(...j);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  for (let k = 0; k < 3 && (await page.evaluate(() => (window as any).__openbim.app.op.hover.axis)) !== 'u'; k++) await page.keyboard.press('Tab');
  await page.mouse.click(...j);
  const end = await at(page, x0, y, 260);
  await page.mouse.move(end[0] + 3, end[1]);
  expect(await anchors(page, wall)).toBeNull(); // 미리보기는 저장하지 않는다
  await page.screenshot({ path: 'test-results/joints.png' });
  await page.mouse.click(end[0] + 3, end[1]);
  const a = await anchors(page, wall);
  expect(a).toHaveLength(1);
  expect(a[0].normal[1]).toBeCloseTo(-1);
  // 벽돌이 벽 끝에서 시작한다: 줄눈의 가운데는 5 바깥. 높이는 그대로
  const off = (((a[0].at[0] - (x0 - 5)) % 100) + 100) % 100;
  expect(Math.min(off, 100 - off)).toBeLessThan(0.1);
  expect(((a[0].at[2] + 5) % 67 + 67) % 67).toBeCloseTo(0, 1);
  expect(await anchors(page, upper)).toEqual(a);
  // 실행 취소 한 번에 둘 다
  await page.keyboard.press('Escape');
  await undo(page);
  expect(await anchors(page, wall)).toBeNull();
  expect(await anchors(page, upper)).toBeNull();
});

test('이어진 벽면 함께를 끄면 그 벽만. Esc는 한 단계씩, 무늬가 없는 면은 알려 준다', async ({ page }) => {
  const { wall, upper, y } = await scene(page);
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), wall);
  await page.getByTestId('prop-joints').click();
  await page.getByTestId('opt-joints-together').uncheck();
  const j = await at(page, 300, y, 62); // 가로 줄눈
  await page.mouse.move(...j);
  for (let k = 0; k < 3 && (await page.evaluate(() => (window as any).__openbim.app.op.hover.axis)) !== 'v'; k++) await page.keyboard.press('Tab');
  await page.mouse.click(...j);
  await expect(page.getByTestId('op-joints-reset')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('op-joints-reset')).toBeDisabled();
  await page.mouse.move(...j);
  for (let k = 0; k < 3 && (await page.evaluate(() => (window as any).__openbim.app.op.hover.axis)) !== 'v'; k++) await page.keyboard.press('Tab');
  await page.mouse.click(...j);
  const to = await at(page, 300, y, 82);
  await page.mouse.click(...to);
  const a = await anchors(page, wall);
  expect(((a[0].at[2] - 82) % 67 + 67.5) % 67).toBeLessThan(2);
  expect(await anchors(page, upper)).toBeNull();
  await page.keyboard.press('Escape');
  // 되돌리기 단추
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), wall);
  await page.getByTestId('prop-joints-reset').click();
  expect(await anchors(page, wall)).toBeNull();
  // 무늬를 없애면 맞출 것이 없다
  await page.evaluate(() => { const o = (window as any).__openbim; o.app.run({ command: 'material.edit', args: { materialId: o.store.query().materials().find((m: any) => m.name === '벽돌').id, surface: null } }); });
  await expect(page.getByTestId('prop-joints')).toHaveCount(0);
});

test('재료 창에서 무늬를 고르고 치수와 색을 바꾼다', async ({ page }) => {
  const { y } = await scene(page);
  await page.getByTestId('rb-materials').click();
  await expect(page.getByTestId('mt-surface-벽돌')).toHaveValue('running');
  await page.getByTestId('mt-surface-벽돌').selectOption('stack');
  await page.getByTestId('mt-surface-height-벽돌').fill('90');
  await page.getByTestId('mt-surface-height-벽돌').press('Enter');
  await page.getByTestId('mt-surface-일반석재').selectOption('beds');
  const get = (n: string) => page.evaluate((n) => (window as any).__openbim.store.query().materials().find((m: any) => m.name === n).surface ?? null, n);
  expect(await get('벽돌')).toEqual({ width: 190, height: 90, joint: 10, shift: 0 });
  expect(await get('일반석재')).toMatchObject({ width: 0, height: 150 });
  await page.screenshot({ path: 'test-results/material-surface.png' });
  await page.getByTestId('mt-surface-일반석재').selectOption('none');
  expect(await get('일반석재')).toBeNull();
  await page.getByTestId('mt-close').click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(200);
  expect(await shade(page, 100, y, 195)).toBeLessThan((await shade(page, 100, y, 150)) - 30);
});

test('입면도를 DXF로 내보내면 줄눈이 따로 된 층의 선으로 나가고, 창에 가린 자리는 끊긴다', async ({ page }) => {
  const { wall, x0, x1 } = await scene(page);
  await page.evaluate((id) => {
    const o = (window as any).__openbim; const q = o.store.query();
    const f = q.all('family').find((x: any) => x.category === 'window');
    const r = o.app.run({ command: 'opening.place', args: { hostId: id, typeId: q.familyTypes(f.id)[0].id, at: [1500, 0] } });
    if (!r.ok) throw new Error(JSON.stringify(r));
  }, wall);
  await page.waitForTimeout(1500);
  await page.getByTestId('rb-export').click();
  await page.getByTestId('export-format').selectOption('dxf2010');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-save').click()]);
  const d = parseDxf(readFileSync(await dl.path()));
  const segs = (d.ents.filter((e) => e.layer === '표면무늬') as any[]).flatMap((e) => (e.pts as number[][]).slice(1).map((p, i) => [e.pts[i][0], e.pts[i][1], p[0], p[1]] as number[]));
  const beds = segs.filter((s) => Math.abs(s[1]! - s[3]!) < 0.01);
  const heads = segs.filter((s) => Math.abs(s[0]! - s[2]!) < 0.01);
  // 가로 줄눈: 가운데 선이 67마다 (−5, 62, 129 …)
  expect(beds.every((s) => Math.abs((((s[1]! + 5) % 67) + 67.5) % 67 - 0.5) < 0.1)).toBe(true);
  expect(new Set(beds.map((s) => Math.round(s[1]!))).size).toBe(44); // 62 … 2943
  // 창이 없는 높이에서는 벽 끝에서 끝까지 한 줄
  const low = beds.filter((s) => Math.round(s[1]!) === 62);
  expect(low).toHaveLength(1);
  expect(Math.min(low[0]![0]!, low[0]![2]!)).toBeCloseTo(x0, 0);
  expect(Math.max(low[0]![0]!, low[0]![2]!)).toBeCloseTo(x1, 0);
  // 창 높이에서는 둘로 끊긴다
  expect(beds.filter((s) => Math.round(s[1]!) === 62 + 67 * 18)).toHaveLength(2);
  expect(heads.length).toBeGreaterThan(500);
});
