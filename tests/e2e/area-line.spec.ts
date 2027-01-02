// 면적선: 밀고 당기기, 기준 고르기, 경계를 자유롭게 고치기 (결정사항 2027-01-02 (4))
import { expect, test, type Page } from '@playwright/test';

const app = (page: Page, fn: (o: any) => unknown) => page.evaluate(`(${fn.toString()})(window.__openbim)`);
/** 안쪽 9 × 4 m, 칸 셋. 실 셋 */
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await app(page, (o) => {
    const q = () => o.store.query();
    const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const levelId = q().levels()[0].id;
    const ty = (n: string) => q().all('type').find((t: any) => t.ifcClass === 'IfcWallType' && t.name.startsWith(n)).id;
    const wall = (n: string, pts: number[][]) => run('wall.create', { levelId, typeId: ty(n), lines: pts.slice(1).map((b, i) => ({ a: pts[i], b })) });
    wall('외벽', [[-150, -150], [-150, 4150], [9150, 4150], [9150, -150], [-150, -150]]);
    for (const x of [3000, 6000]) wall('내벽', [[x, -150], [x, 4150]]);
    for (const [i, name] of ['침실', '거실', '주방'].entries()) run('room.create', { levelId, at: [1500 + 3000 * i, 2000], name });
  });
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.target.set(4500, 1500, 0); v.view.halfHeight = 4500; v.updateCamera(); });
}
const at = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => { const v = (window as any).__openbim.viewport; const s = v.toScreen(x, y, 0); const r = v.canvas.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }; }, [x, y] as const);
const drag = async (page: Page, a: [number, number], b: [number, number], drop = true) => {
  const [p, q] = [await at(page, ...a), await at(page, ...b)];
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps: 3 });
  await page.mouse.move(q.x, q.y, { steps: 3 });
  if (drop) await page.mouse.up();
};
const line = (page: Page) => app(page, (o) => o.store.query().all('areaLine')[0] ?? null) as Promise<any>;

test('밀고 당기기, 기준, 경계 고치기, 되돌리기', async ({ page }) => {
  await open(page);
  await page.getByTestId('browser-areas').click();
  await page.getByTestId('area-lines').click();
  await expect(page.getByTestId('area-edge')).toHaveCount(6);
  await expect(page.getByTestId('legal-in')).toHaveCount(3);
  await expect(page.getByTestId('prop-area-state')).toContainText('자동');
  await page.screenshot({ path: 'test-results/area-line.png' });

  // 오른쪽 외벽의 선을 벽 전체의 중심선 가까이로 끌면 달라붙는다 (구조 중심에서 85 바깥)
  await drag(page, [9150, 2000], [9225, 2000], false);
  await expect(page.getByTestId('area-note').first()).toContainText('벽 전체 중심선');
  await page.screenshot({ path: 'test-results/area-line-drag.png' });
  await page.mouse.up();
  expect((await line(page)).shifts).toEqual([expect.objectContaining({ outer: 'center' })]);
  await expect(page.getByTestId('area-basis-center')).toHaveClass(/on/);
  await expect(page.getByTestId('prop-area-offset')).toHaveValue('85.00');
  await expect(page.locator('[data-testid="area-edge"][data-edited="1"]')).toHaveCount(1);
  await page.getByTestId('area-basis-inside').click();
  await expect(page.getByTestId('prop-area-offset')).toHaveValue('-150.00');
  await page.getByTestId('area-to-auto').click();
  expect(await line(page)).toBeNull();

  // 안쪽 벽: 숫자로 옮기고, 벽의 면에서 멈춘다
  const c = await at(page, 3000, 3000);
  await page.mouse.click(c.x, c.y);
  await expect(page.getByTestId('prop-area-kind')).toContainText('실 사이의 벽');
  await expect(page.getByTestId('prop-area-kind')).toContainText('침실');
  await page.getByTestId('prop-area-offset').fill('500');
  await page.getByTestId('prop-area-offset').press('Enter');
  await expect(page.getByTestId('prop-area-offset')).toHaveValue('150.00');
  await page.keyboard.press('Control+z');
  expect(await line(page)).toBeNull();

  // 벽 밖까지 민 바깥 경계는 그만큼의 조각이 된다
  await drag(page, [1500, 4150], [1500, 5150]);
  expect((await line(page)).add).toHaveLength(1);
  await expect(page.getByTestId('prop-area-state')).toContainText('경계를 고침');
  await page.keyboard.press('Control+z');

  // 꼭짓점이 바뀌는 수정은 물어본다
  await drag(page, [4500, 4150], [4500, -900]);
  await expect(page.getByTestId('area-free-dialog')).toContainText('꼭짓점이 바뀝니다');
  await page.getByTestId('area-free-cancel').click();
  expect(await line(page)).toBeNull();
  await page.getByTestId('area-free').click();
  await page.screenshot({ path: 'test-results/area-free-ask.png' });
  await page.getByTestId('area-free-go').click();
  await expect(page.getByTestId('area-edge')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/area-free.png' });
  // 발코니: 경계에 붙여 네모를 그린다
  await page.getByTestId('rb-tool-rect').click();
  for (const [x, y] of [[1000, -150], [8000, -1650]] as const) { const s = await at(page, x, y); await page.mouse.move(s.x, s.y, { steps: 2 }); await page.mouse.click(s.x, s.y); }
  await page.screenshot({ path: 'test-results/area-free2.png' });
  await page.getByTestId('rb-finish').click();
  await expect(page.getByTestId('toast')).toContainText('다시 나눴습니다');
  await expect(page.getByTestId('room-label').filter({ hasText: '거실' })).toContainText('17.40');
  await page.screenshot({ path: 'test-results/area-free3.png' });
  expect((await line(page)).add).toHaveLength(1);

  // 다시 밀고 당긴다: 발코니의 앞선을 500 더 내밀고, 안쪽 벽의 선도 옮긴다
  await drag(page, [4500, -1650], [4500, -2150]);
  await expect(page.getByTestId('room-label').filter({ hasText: '거실' })).toContainText('18.90');
  await drag(page, [3000, 2500], [3120, 2500]); // 벽의 마감면(150)에 붙는다
  await expect(page.getByTestId('room-label').filter({ hasText: '거실' })).toContainText('17.95');
  await expect(page.getByTestId('prop-area-state')).toContainText('경계를 고침');
  // 벽이 바뀌면 다시 보라고 한다
  await app(page, (o) => {
    const wall = o.store.query().all('element').find((e: any) => e.recipe.line.a[0] === 9150 && e.recipe.line.b[0] === 9150);
    o.executor.execute({ command: 'elements.move', args: { ids: [wall.id], delta: [600, 0, 0] } });
  });
  await expect(page.getByTestId('area-stale')).toBeVisible();
  await page.getByTestId('room-areas').click();
  await expect(page.getByTestId('area-level-레벨 1')).toContainText('벽이 바뀜');
  await expect(page.getByTestId('area-row').nth(0)).toContainText('면적선 고침');
  await page.screenshot({ path: 'test-results/area-line-table.png' });
  await page.keyboard.press('Escape');
  await page.getByTestId('area-confirm').click();
  await expect(page.getByTestId('area-stale')).toHaveCount(0);
  await page.getByTestId('area-reset').click();
  expect(await line(page)).toBeNull();
  // 실 도구로 돌아간다
  await page.getByTestId('room-mode-room').click();
  await expect(page.getByTestId('opt-room-name')).toBeVisible();
  await expect(page.getByTestId('area-edge')).toHaveCount(0);
});

test('실 구분선도 밀고, 스케치를 취소하면 면적선으로 돌아온다', async ({ page }) => {
  await open(page);
  await app(page, (o) => {
    const q = o.store.query();
    o.executor.execute({ command: 'roomLine.create', args: { levelId: q.levels()[0].id, lines: [{ a: [6150, 2500], b: [9000, 2500] }] } });
  });
  await page.getByTestId('rb-room').click();
  await page.getByTestId('room-mode-area').click();
  await expect(page.locator('[data-testid="area-edge"][data-kind="line"]')).toHaveCount(1);
  await drag(page, [7500, 2500], [7500, 3000]);
  const y = await app(page, (o) => { const q = o.store.query(); const l = q.all('roomLine')[0]; return l.ends.map((e: any) => ('at' in e ? e.at[1] : null)); });
  expect(await line(page)).toBeNull();
  expect(y).toBeTruthy();
  await expect(page.getByTestId('room-label').filter({ hasText: '주방' })).not.toContainText('7.1');
  await page.getByTestId('area-free').click();
  await page.getByTestId('area-free-go').click();
  await page.getByTestId('rb-cancel').click();
  await expect(page.getByTestId('area-edge')).not.toHaveCount(0);
  await expect(page.getByTestId('room-mode-area')).toHaveClass(/on/);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('area-edge')).toHaveCount(0);
});
