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

/** 볼록한 쪽이 -Y를 보는 휜 벽 둘을 위아래로 (반지름 약 3 m) */
async function curved(page: Page, surface: object) {
  await page.goto('/');
  return page.evaluate((surface) => {
    const o = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const q = o.store.query();
    const levelId = q.levels()[0].id;
    const typeId = q.all('type').find((t: any) => t.ifcClass === 'IfcWallType').id;
    go('material.edit', { materialId: q.materials().find((m: any) => m.name === '벽돌').id, surface });
    const line = { a: [3000, 0], b: [-3000, 0], mid: [0, -3000] };
    const [low] = go('wall.create', { levelId, typeId, height: 1500, lines: [line] }).elementIds;
    const [up] = go('wall.create', { levelId, typeId, height: 1500, baseOffset: 1500, lines: [line] }).elementIds;
    o.app.setSelection([]);
    o.app.setGrid({ ...o.app.grid, on3d: false, on2d: false });
    o.app.openView(o.store.query().all('view').find((v: any) => v.viewType === 'elevation' && v.angle === 90).id);
    const b = o.app.modelView.bounds();
    const v = o.viewport;
    v.view.halfHeight = 700; v.view.target.set(0, b.min.y, 600); v.updateCamera();
    return { low, up, r: -b.min.y as number };
  }, surface);
}
const patternLines = async (page: Page) => {
  await page.getByTestId('rb-export').click();
  await page.getByTestId('export-format').selectOption('dxf2010');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-save').click()]);
  const d = parseDxf(readFileSync(await dl.path()));
  return (d.ents.filter((e) => e.layer === '표면무늬') as any[]).flatMap((e) => (e.pts as number[][]).slice(1).map((p, i) => [e.pts[i][0], e.pts[i][1], p[0], p[1]] as number[]));
};
const axis = async (page: Page, want: string, p: readonly [number, number]) => {
  await page.mouse.move(...p);
  for (let k = 0; k < 3 && (await page.evaluate(() => (window as any).__openbim.app.op.hover?.axis)) !== want; k++) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => (window as any).__openbim.app.op.hover?.axis)).toBe(want);
};

test('휜 벽: 가로줄만 있는 무늬를 위아래 벽과 함께 맞추고, 입면도 DXF에 끝에서 끝까지 나간다', async ({ page }) => {
  const { low, up, r } = await curved(page, { width: 0, height: 150, joint: 5, shift: 0 });
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), low);
  await page.getByTestId('prop-joints').click();
  // 줄눈의 가운데는 −2.5에서 155마다. 617.5의 것을 700으로
  const j = await at(page, 300, -Math.sqrt(r * r - 300 * 300), 617.5);
  await page.mouse.click(...j);
  const to = await at(page, 300, -Math.sqrt(r * r - 300 * 300), 700);
  await page.mouse.move(...to);
  await page.screenshot({ path: 'test-results/joints-curved.png' });
  await page.mouse.click(...to);
  const a = await anchors(page, low);
  expect(a).toHaveLength(1);
  expect(await anchors(page, up)).toEqual(a);
  const z = a[0].at[2] as number;
  expect((((z - 700) % 155) + 155 + 2) % 155).toBeLessThan(4);
  await page.keyboard.press('Escape');
  const segs = await patternLines(page);
  expect(segs.length).toBeGreaterThan(10);
  expect(segs.every((s) => Math.abs(s[1]! - s[3]!) < 0.01 && Math.abs(((((s[1]! - z) % 155) + 155 + 1) % 155) - 1) < 0.1)).toBe(true);
  const xs = segs.flatMap((s) => [s[0]!, s[2]!]);
  expect(Math.min(...xs)).toBeLessThan(-r * 0.98);
  expect(Math.max(...xs)).toBeGreaterThan(r * 0.98);
  // 한 줄이 끊기지 않는다
  const rows = new Map<number, number>();
  for (const s of segs) rows.set(Math.round(s[1]!), (rows.get(Math.round(s[1]!)) ?? 0) + Math.abs(s[2]! - s[0]!));
  for (const len of rows.values()) expect(len).toBeGreaterThan(r * 1.95);
});

test('휜 벽: 벽돌의 세로 줄눈도 원둘레를 따라 옮긴다', async ({ page }) => {
  const { low, r } = await curved(page, { width: 190, height: 57, joint: 10, shift: 0.5 });
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), low);
  await page.getByTestId('prop-joints').click();
  await page.getByTestId('opt-joints-together').uncheck();
  const on = (deg: number, z: number) => at(page, r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180), z);
  const p = await on(3, 28 + 67 * 6);
  await axis(page, 'u', p);
  await page.mouse.click(...p);
  const q = await on(5, 28 + 67 * 6);
  await page.mouse.click(...q);
  const [a] = await anchors(page, low);
  // 맞춘 점은 벽 겉면 위에 있고, 5° 자리와의 원둘레 거리가 반 장(100)의 배수다
  expect(Math.hypot(a.at[0], a.at[1])).toBeCloseTo(r, 0);
  const s = (Math.atan2(a.at[1], a.at[0]) - ((5 - 90) * Math.PI) / 180) * r;
  expect((((s % 100) + 100 + 4) % 100)).toBeLessThan(8);
  // 다시 옮겨도 하나만 남는다
  await axis(page, 'v', p);
  await page.mouse.click(...p);
  await page.mouse.click(...(await on(-20, 500)));
  expect(await anchors(page, low)).toHaveLength(1);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'test-results/joints-curved-brick.png' });
  const segs = await patternLines(page);
  expect(segs.filter((x) => Math.abs(x[0]! - x[2]!) < 0.01).length).toBeGreaterThan(500);
});

test('세로줄만: 목록에서 고르면 바닥부터 꼭대기까지 한 줄씩', async ({ page }) => {
  await scene(page);
  await page.getByTestId('rb-materials').click();
  await page.getByTestId('mt-surface-벽돌').selectOption('heads');
  await expect(page.getByTestId('mt-surface-height-벽돌')).toHaveValue('0');
  await expect(page.getByTestId('mt-surface-벽돌')).toHaveValue('heads');
  await page.getByTestId('mt-surface-벽돌').selectOption('custom');
  await expect(page.getByTestId('mt-surface-height-벽돌')).toHaveValue('57');
  await page.getByTestId('mt-surface-벽돌').selectOption('heads');
  await page.getByTestId('mt-close').click();
  const segs = await patternLines(page);
  expect(segs.length).toBeGreaterThan(15);
  expect(segs.every((s) => Math.abs(s[0]! - s[2]!) < 0.01)).toBe(true);
});

test('등분: 이어진 벽 전체를 나누고, 벽 길이를 바꾸면 다시 나눈다', async ({ page }) => {
  await page.goto('/');
  const ids = await page.evaluate(() => {
    const o = (window as any).__openbim;
    const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const q = o.store.query();
    const levelId = q.levels()[0].id, typeId = q.all('type').find((t: any) => t.ifcClass === 'IfcWallType').id;
    const wall = (b: number, baseOffset: number) => go('wall.create', { levelId, typeId, height: 1500, ...(baseOffset ? { baseOffset } : {}), lines: [{ a: [b, 0], b: [0, 0] }] }).elementIds[0];
    const r = { low: wall(5000, 0), up: wall(5000, 1500) };
    o.app.setSelection([]);
    o.app.setGrid({ ...o.app.grid, on3d: false, on2d: false });
    o.app.openView(o.store.query().all('view').find((v: any) => v.viewType === 'elevation' && v.angle === 90).id);
    o.viewport.view.halfHeight = 1900; o.viewport.view.target.set(2500, -300, 1500); o.viewport.updateCamera();
    return r;
  });
  await page.getByTestId('rb-materials').click();
  await page.getByTestId('mt-surface-벽돌').selectOption('heads');
  await page.getByTestId('mt-surface-width-벽돌').fill('600');
  await page.getByTestId('mt-surface-width-벽돌').press('Enter');
  await page.getByTestId('mt-surface-fit-벽돌').selectOption('width');
  await page.screenshot({ path: 'test-results/surface-fit-dialog.png' });
  await page.getByTestId('mt-close').click();
  /** 줄눈의 자리들과 벽의 양 끝 */
  const gaps = async () => {
    const xs = [...new Set((await patternLines(page)).filter((s) => Math.abs(s[0]! - s[2]!) < 0.01).map((s) => Math.round(s[0]! * 100) / 100))].sort((a, b) => a - b);
    const b = await page.evaluate(() => { const b = (window as any).__openbim.app.modelView.bounds(); return [b.min.x, b.max.x] as [number, number]; });
    return { xs, b };
  };
  const check = ({ xs, b }: { xs: number[]; b: [number, number] }) => {
    const pitch = (b[1] - b[0] + 5) / (xs.length + 1);
    xs.forEach((x, i) => expect(x).toBeCloseTo(b[0] - 2.5 + pitch * (i + 1), 0));
    expect(Math.abs(pitch - 605)).toBeLessThan(40);
  };
  const one = await gaps();
  check(one);
  // 줄자가 줄눈에 붙는다: 멀리서는 가운데끼리(한 장 + 줄눈), 가까이서는 가장자리끼리(한 장)
  const pitch = (one.b[1] - one.b[0] + 5) / (one.xs.length + 1);
  const length = async () => parseFloat((await page.getByTestId('measure-length').textContent())!.replace(/[^\d.]/g, ''));
  await page.getByTestId('view-measure').click();
  const go = async (x: number, z: number, dx: number) => { const p = await at(page, x, -300, z); await page.mouse.move(p[0] + dx, p[1]); await page.mouse.click(p[0] + dx, p[1]); };
  await go(one.xs[3]!, 1000, 4);
  await page.mouse.move(...(await at(page, one.xs[4]!, -300, 1000)));
  await expect(page.locator('.measure-layer .snap')).toHaveText(/줄눈|직각/);
  await go(one.xs[4]!, 1000, -5);
  expect(Math.abs((await length()) - pitch)).toBeLessThan(0.02);
  await page.screenshot({ path: 'test-results/measure-joints.png' });
  await page.keyboard.press('Escape');
  await page.evaluate((x) => { const v = (window as any).__openbim.viewport; v.view.halfHeight = 150; v.view.target.x = x; v.view.target.z = 1000; v.updateCamera(); }, one.xs[3]! + 2.5);
  await go(one.xs[3]! + 2.5, 1000, 2);
  await page.evaluate((x) => { const v = (window as any).__openbim.viewport; v.view.target.x = x; v.updateCamera(); }, one.xs[4]! - 2.5);
  await go(one.xs[4]! - 2.5, 1000, -2);
  expect(Math.abs((await length()) - (pitch - 5))).toBeLessThan(0.02);
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.halfHeight = 1900; v.view.target.set(2500, -300, 1500); v.updateCamera(); });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'test-results/surface-fit.png' });
  // 둘 다 늘린다
  await page.evaluate(({ low, up }) => {
    const o = (window as any).__openbim;
    for (const wallId of [low, up]) { const r = o.executor.execute({ command: 'wall.edit', args: { elementId: wallId, line: { a: [5900, 0], b: [0, 0] } } }); if (!r.ok) throw new Error(JSON.stringify(r)); }
  }, ids);
  const two = await gaps();
  check(two);
  expect(two.xs.length).toBeGreaterThan(one.xs.length);
  // 등분한 방향은 옮기지 않는다
  await page.evaluate((id) => (window as any).__openbim.app.setSelection([id]), ids.low);
  await page.getByTestId('prop-joints').click();
  await page.mouse.click(...(await at(page, 2500, -300, 700)));
  await expect(page.getByText('등분한 무늬는 면의 끝에 저절로 맞습니다').first()).toBeVisible();
});
