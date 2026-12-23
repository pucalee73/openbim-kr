import { expect, test, type Page } from '@playwright/test';

// 선 스냅: 옆에서 본 레벨 면에 직각, 스케치 선의 근처점·직각

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const look = (page: Page, theta: number, phi: number, half: number, target: [number, number, number]) =>
  page.evaluate(([th, ph, h, t]) => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = th;
    v.view.phi = ph;
    v.view.halfHeight = h;
    v.view.target.set(...(t as [number, number, number]));
    v.updateCamera();
  }, [theta, phi, half, target] as const);
const FRONT = -Math.PI / 2;
const TOP = Math.PI / 2 - 1e-4;
/** 모델 좌표에서 (dx, dy) px 벗어난 곳 */
const at = (page: Page, p: readonly number[], dx = 0, dy = 0) =>
  page.evaluate(([[x, y, z], dx, dy]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z ?? 0);
    return { x: r.left + q.x + (dx as number), y: r.top + q.y + (dy as number) };
  }, [p, dx, dy] as any);
const move = async (page: Page, p: readonly number[], dx = 0, dy = 0) => {
  const q = await at(page, p, dx, dy);
  await page.mouse.move(q.x - 1, q.y);
  await page.mouse.move(q.x, q.y);
  return q;
};
const click = async (page: Page, p: readonly number[], dx = 0, dy = 0) => {
  const q = await move(page, p, dx, dy);
  await page.mouse.click(q.x, q.y);
};
const type = async (page: Page, ...texts: string[]) => {
  for (const x of texts) {
    await page.keyboard.type(x);
    await page.keyboard.press('Enter');
  }
};
const label = (page: Page, text: string) => expect(page.locator('.lbl', { hasText: text }).first()).toBeVisible();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('정면에서 이동: 레벨 면에 직각으로 붙고 깊이·가로는 그대로', async ({ page }) => {
  await page.evaluate(() => {
    const o = (window as any).__openbim;
    o.app.run({ command: 'level.create', args: { elevation: 3300, name: '2층' } });
    const levelId = o.store.query().levels()[0].id;
    const r = o.app.run({ command: 'extrusion.create', args: { levelId, profile: [[503.5, 700], [1503.5, 700], [1503.5, 1700], [503.5, 1700]], height: 500, baseOffset: 1234.5 } });
    o.app.select(r.result.elementId);
  });
  const el = () => page.evaluate(() => { const e = (window as any).__openbim.store.query().all('element')[0]; return { off: e.params.baseOffset ?? 0, p: e.recipe.profile.outer[0] }; });
  await look(page, FRONT, 0, 3000, [1000, 0, 1600]);
  await rb(page, 'op-move');
  await click(page, [503.5, 700, 1234.5]); // 왼쪽 아래 꼭짓점
  await page.keyboard.press('F8'); // Ortho 끔 — 직각은 스스로 잡혀야 한다
  await move(page, [503.5, 700, 0], 7, -5);
  await label(page, '레벨 1 · 직각');
  await page.screenshot({ path: 'test-results/level-perp.png' });
  await click(page, [503.5, 700, 0], 7, -5);
  expect(await el()).toEqual({ off: 0, p: [503.5, 700] });
  // 위의 레벨에도, 직각 자리가 아니면 근처점 (높이만 레벨에)
  await rb(page, 'op-move');
  await click(page, [503.5, 700, 0]);
  await move(page, [2000, 700, 3300], 0, 6);
  await label(page, '2층 · 근처점');
  await click(page, [2000, 700, 3300], 0, 6);
  const r = await el();
  expect(r.off).toBe(3300);
  expect(r.p[1]).toBe(700);
  expect(Math.abs(r.p[0] - 2000)).toBeLessThan(20);
  expect((r.p[0] - 503.5) % 10).toBeCloseTo(0, 5);
});

test('정면에서 3D 경로: 깊이를 유지한 채 레벨 면에 직각', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.run({ command: 'level.create', args: { elevation: 3000, name: '2층' } }));
  await rb(page, 'inPlace');
  await rb(page, 'ip-sweep');
  await rb(page, 'sk-path3d');
  await type(page, '0,500,900');
  await look(page, FRONT, 0, 3000, [1000, 0, 1500]);
  const pts = () => page.evaluate(() => (window as any).__openbim.app.op.points);
  await click(page, [1500, 500, 1700]); // 축을 벗어난 자리도 앞 점 깊이에
  const p = (await pts())[1];
  expect(p[1]).toBe(500);
  expect(Math.abs(p[2] - 1700)).toBeLessThan(20);
  await click(page, [p[0], 500, 3000], 5, 5);
  expect((await pts())[2]).toEqual([p[0], 500, 3000]);
  await click(page, [2500, 500, 0], 0, -5);
  expect((await pts())[3].slice(1)).toEqual([500, 0]);
});

test('스케치: 선 가까이 가면 근처점, 앞 점이 있으면 직각, 끝점이 먼저, 꼭짓점 끌기', async ({ page }) => {
  await look(page, FRONT, TOP, 3000, [1500, 1000, 0]);
  await page.evaluate(() => (window as any).__openbim.app.enterSketch());
  await rb(page, 'tool-line');
  await type(page, '0,0', '3000,1500'); // 비스듬한 선
  await page.keyboard.press('Escape');
  await rb(page, 'tool-line');
  const st = () => page.evaluate(() => { const s = (window as any).__openbim.app.sketch.session.state; return { chain: s.chain, opens: s.opens }; });
  // 선에서 5 px 떨어진 곳 → 선 위
  await move(page, [2000, 1000], 2, 5);
  await label(page, '근처점');
  await expect(page.getByTestId('snap-mark')).toBeVisible();
  await page.screenshot({ path: 'test-results/line-near.png' });
  await click(page, [2000, 1000], 2, 5);
  const a = (await st()).chain[0];
  expect(Math.abs(a[0] * 0.5 - a[1])).toBeLessThan(0.02);
  expect(Math.abs(a[0] - 2000)).toBeLessThan(60);
  // 끝점이 가까우면 끝점
  await page.keyboard.press('Escape');
  await rb(page, 'tool-line');
  await click(page, [3000, 1500], -5, 4);
  expect((await st()).chain[0].slice(0, 2)).toEqual([3000, 1500]);
  await page.keyboard.press('Escape');
  // 직각: (0, 2000)에서 비스듬한 선으로 → 발 (800, 400)
  await rb(page, 'tool-line');
  await type(page, '0,2000');
  await click(page, [800, 400], 5, 3);
  expect((await st()).chain.at(-1).slice(0, 2)).toEqual([800, 400]);
  await page.keyboard.press('Escape');
  // Ortho 방향이면 그 방향과 선이 만나는 점 (방향은 그대로)
  await rb(page, 'tool-line');
  await type(page, '0,750.5');
  await click(page, [1501, 750.5], 6, 2);
  expect((await st()).chain.at(-1).slice(0, 2)).toEqual([1501, 750.5]);
  await page.keyboard.press('Escape');
  // 꼭짓점 끌기도 다른 선에 붙는다
  const n = (await st()).opens.length;
  await page.keyboard.press('Escape');
  const from = await at(page, [0, 2000]);
  const to = await at(page, [2400, 1200], 0, -5);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  const s = await st();
  expect(s.opens).toHaveLength(n);
  expect(s.opens.flat().some((v: number[]) => Math.abs(v[0]! - 2400) < 60 && Math.abs(v[0]! * 0.5 - v[1]!) < 0.02)).toBe(true);
});
