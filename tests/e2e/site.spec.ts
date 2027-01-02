// 대지경계선과 정북 방향 높이 제한 (결정사항 2026-12-31 (5))
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { parseDxf } from '../../src/underlay/dxf';

const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen(x, y, z); return { x: s.x + r.left, y: s.y + r.top }; }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number, z = 0) => { const p = await at(page, x, y, z); await page.mouse.move(p.x + 3, p.y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); };
const site = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('site')[0]);
const over = (page: Page) => page.evaluate(() => (window as any).__openbim.app.siteOver.map((o: any) => [Math.round(o.height), Math.round(o.short)]));
const run = (page: Page, command: string, args: object) => page.evaluate(([command, args]) => { const r = (window as any).__openbim.app.run({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; }, [command, args] as const) as Promise<any>;

test('대지경계선을 그리고 높이 제한을 켜면 넘은 요소가 나온다. 고치면 저절로 없어지고, 뷰마다 알맞게 그린다', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.target.set(10000, 13000, 0); v.view.halfHeight = 16000; v.updateCamera(); });
  await page.getByTestId('rb-site').click();
  await page.getByTestId('site-draw').click();
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 대지경계선');
  await page.getByTestId('rb-tool-rect').click();
  await click(page, 2000, 0);
  await click(page, 20000, 25000);
  await page.getByTestId('rb-finish').click();
  let s = await site(page);
  expect(s.boundary.outer).toHaveLength(4);
  const [xs, ys] = [0, 1].map((k) => s.boundary.outer.map((p: number[]) => p[k]!));
  const [x0, north] = [Math.min(...xs!), Math.max(...ys!)];
  await expect(page.getByTestId('site-area')).toContainText('m²');
  await page.getByTestId('site-on').click();
  await expect(page.getByTestId('site-over')).toContainText('없음');
  s = await site(page);
  expect(s.setback).toEqual({ rule: '2026-11', steps: [[10000, 1500], [17000, 5000]], ratio: 0.5 });
  await page.screenshot({ path: 'test-results/site-plan.png' });
  // 12 m 건물을 북쪽 경계에서 3 m에: 10 m 위가 2 m 모자란다
  const levelId = await page.evaluate(() => (window as any).__openbim.store.query().levels()[0].id);
  const { elementId } = await run(page, 'extrusion.create', { levelId, profile: [[x0 + 2000, 5000], [x0 + 12000, 5000], [x0 + 12000, north - 3000], [x0 + 2000, north - 3000]], height: 12000 });
  await expect.poll(() => over(page)).toEqual([[2000, 2000]]);
  await page.getByTestId('browser-view-3D 뷰').click();
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.theta = 0.9; v.view.phi = 0.45; v.view.target.set(11000, 14000, 7000); v.view.halfHeight = 17000; v.updateCamera(); });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/site-3d.png' });
  await page.getByTestId('site-over-item').click();
  expect(await page.evaluate(() => (window as any).__openbim.app.selection)).toEqual([elementId]);
  // 종전 기준이면 1 m 위도 걸린다. 도로가 있으면 풀린다
  await page.getByTestId('site-rule').selectOption('2023-09');
  await expect.poll(() => over(page)).toEqual([[2000, 3000]]);
  await page.getByTestId('site-rule').selectOption('2026-11');
  const edge = Number((await page.locator('[data-testid^="site-beyond-"]').getAttribute('data-testid'))!.split('-').at(-1));
  await page.getByTestId(`site-beyond-${edge}`).fill('4000');
  await page.getByTestId(`site-beyond-${edge}`).press('Enter');
  await expect.poll(() => over(page)).toEqual([]);
  expect((await site(page)).boundarySides).toEqual([{ edge, beyond: 4000 }]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => over(page)).toHaveLength(1);
  // 사이트로 구분한 것은 건물이 아니다
  await run(page, 'elements.setPart', { ids: [elementId], part: 'site' });
  await expect.poll(async () => { await page.evaluate(() => { const a = (window as any).__openbim.app; a.siteSig = ''; a.refresh(); }); await page.waitForTimeout(200); return over(page); }).toEqual([]);
  await page.keyboard.press('Control+z');
  // 단면도: 자른 자리의 제한선
  await run(page, 'view.create', { viewType: 'section', line: [[x0 + 6000, -2000], [x0 + 6000, north + 2000]], depth: 5000, name: '남북 단면' });
  await page.getByTestId('browser-view-남북 단면').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/site-section.png' });
  expect(await page.evaluate(() => (window as any).__openbim.app.siteView.state.parts)).toBe(1);
  // 끄고 지운다
  await page.getByTestId('site-off').click();
  expect((await site(page)).setback).toBeUndefined();
  await page.getByTestId('site-remove').click();
  await expect(page.getByTestId('site-draw')).toBeVisible();
});

test('링크한 선을 골라 대지경계선으로. 고치다 취소하면 그대로다', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('browser-view-레벨 1').click();
  const pts = [[0, 0], [15000, 0], [17000, 12000], [9000, 21000], [-1000, 18000]];
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LWPOLYLINE', '8', 'LOT', '90', '5', '70', '1', ...pts.flatMap(([x, y]) => ['10', String(x), '20', String(y)]), '0', 'ENDSEC', '0', 'EOF'].join('\n');
  await page.evaluate(() => { delete (window as any).showOpenFilePicker; });
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('rb-link').click();
  await (await chooser).setFiles({ name: 'lot.dxf', mimeType: 'application/dxf', buffer: Buffer.from(dxf) });
  await expect.poll(() => page.evaluate(() => (window as any).__openbim.store.query().underlays().length)).toBe(1);
  await page.waitForTimeout(500);
  await page.evaluate(() => { const o = (window as any).__openbim; const u = o.store.query().underlays()[0]; o.app.run({ command: 'underlay.edit', args: { underlayId: u.id, origin: [0, 0], unit: 1 } }); const v = o.viewport; v.view.target.set(8000, 10000, 0); v.view.halfHeight = 14000; v.updateCamera(); });
  await page.keyboard.press('s');
  await page.keyboard.press('t');
  await page.getByTestId('site-draw').click();
  await page.getByTestId('rb-tool-pick').click(); // 단축키 PL은 0.9초 안에 이어 눌러야 해서 느린 기계에서 놓친다
  for (let i = 0; i < 5; i++) { const [p, q] = [pts[i]!, pts[(i + 1) % 5]!]; await click(page, p[0]! * 0.6 + q[0]! * 0.4, p[1]! * 0.6 + q[1]! * 0.4); }
  await page.screenshot({ path: 'test-results/site-pick.png' });
  await page.getByTestId('rb-finish').click();
  const s = await site(page);
  expect(s.boundary.outer.map((p: number[]) => p.map(Math.round)).sort()).toEqual([...pts].sort());
  await page.getByTestId('site-on').click();
  await expect(page.locator('[data-testid^="site-beyond-"]')).toHaveCount(2); // 북쪽을 보는 변 둘
  await page.getByTestId('site-edit').click();
  await expect(page.getByTestId('site-box')).toBeHidden();
  await page.getByTestId('rb-cancel').click();
  await expect(page.getByTestId('site-box')).toBeVisible();
  expect(await site(page)).toEqual({ ...s, setback: { rule: '2026-11', steps: [[10000, 1500], [17000, 5000]], ratio: 0.5 } });
});

test('위치와 진북을 대지 창에서 넣고, 경계선과 제한선이 DXF에 들어간다', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('browser-view-레벨 1').click();
  await page.getByTestId('rb-site').click();
  await expect(page.getByTestId('site-lat')).toHaveValue('');
  // 하나만 넣은 동안은 기다린다
  await page.getByTestId('site-lat').fill('37.2');
  await page.getByTestId('site-lat').press('Tab');
  expect((await site(page)).latitude).toBeUndefined();
  await expect(page.getByTestId('site-lon')).toBeFocused();
  await page.keyboard.type('126.8');
  await page.keyboard.press('Tab');
  expect(await site(page)).toMatchObject({ latitude: 37.2, longitude: 126.8 });
  // 지도에서 복사한 짝
  await page.getByTestId('site-lon').fill('37.1996, 126.8312');
  await page.getByTestId('site-lon').press('Enter');
  expect(await site(page)).toMatchObject({ latitude: 37.1996, longitude: 126.8312 });
  await expect(page.getByTestId('site-lat')).toHaveValue('37.1996');
  await page.getByTestId('site-north').fill('-10');
  await page.getByTestId('site-north').press('Enter');
  expect((await site(page)).trueNorth).toBe(-10);
  await page.getByTestId('site-place').selectOption('busan');
  expect(await site(page)).toMatchObject({ latitude: 35.18, longitude: 129.08 });
  await page.getByTestId('site-place').selectOption('');
  expect((await site(page)).latitude).toBeUndefined();
  await run(page, 'project.setLocation', { trueNorth: 0 });
  await run(page, 'site.setBoundary', { profile: [[0, 0], [20000, 0], [20000, 30000], [0, 30000]], arcs: [{ edge: 0, mid: [10000, -2000] }] });
  await page.getByTestId('site-on').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/site-location.png' });
  const dxf = async () => {
    await page.getByTestId('rb-export').click();
    await page.getByTestId('export-format').selectOption('dxf2010');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-save').click()]);
    await expect(page.getByTestId('export-dialog')).toBeHidden();
    return parseDxf(readFileSync(await dl.path()));
  };
  // 요소가 하나도 없어도 대지만 내보낼 수 있다
  const plan = await dxf();
  const on = (d: typeof plan, layer: string) => d.ents.filter((e) => e.layer === layer) as any[];
  const [lot] = on(plan, '대지경계선');
  expect(lot.closed).toBe(true);
  expect(lot.pts.map((p: number[]) => p.slice(0, 2).map(Math.round)).sort()).toEqual([[0, 0], [20000, 0], [20000, 30000], [0, 30000]].sort());
  expect(lot.pts.filter((p: number[]) => p[3])).toHaveLength(1);
  expect(on(plan, '정북높이제한').map((e) => Math.round(e.pts[0][1])).sort()).toEqual([21500, 25000, 28500]);
  // 단면도에는 잘린 자리의 제한선
  const levelId = await page.evaluate(() => (window as any).__openbim.store.query().levels()[0].id);
  await run(page, 'extrusion.create', { levelId, profile: [[2000, 5000], [12000, 5000], [12000, 20000], [2000, 20000]], height: 9000 });
  await run(page, 'view.create', { viewType: 'section', line: [[6000, -2000], [6000, 32000]], depth: 5000, name: '남북' });
  await page.getByTestId('browser-view-남북').click();
  await page.waitForTimeout(500);
  const cut = await dxf();
  expect(on(cut, '대지경계선')).toHaveLength(0);
  const ys = on(cut, '정북높이제한').flatMap((e) => e.pts.map((p: number[]) => Math.round(p[1]!)));
  expect(Math.min(...ys)).toBe(0);
  expect([10000, 17000].every((y) => ys.includes(y))).toBe(true);
  // 숨기면 빠진다
  await page.getByTestId('site-hide').click();
  expect(on(await dxf(), '정북높이제한')).toHaveLength(0);
});
