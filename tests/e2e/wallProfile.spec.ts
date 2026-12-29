import { expect, test, type Page } from '@playwright/test';

// 벽 프로파일 편집, 참조 평면의 이동·복사·회전·대칭과 나란한 면에 붙기, 숫자 칸의 셈, 스케치 다중 복사

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const { viewport: v } = (window as any).__openbim;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const move = async (page: Page, x: number, y: number, z = 0, dx = 0) => {
  const q = await at(page, x, y, z);
  await page.mouse.move(q.x + dx + 1, q.y);
  await page.mouse.move(q.x + dx, q.y);
  return { x: q.x + dx, y: q.y };
};
const click = async (page: Page, x: number, y: number, z = 0, dx = 0) => {
  const q = await move(page, x, y, z, dx);
  await page.mouse.click(q.x, q.y);
};
const run = (page: Page, command: string, args: object): Promise<any> =>
  page.evaluate(([command, args]) => {
    const r = (window as any).__openbim.app.run({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result;
  }, [command, args] as const);
const refs = (page: Page): Promise<{ id: string; line: number[][]; dir: number[] }[]> => page.evaluate(() => (window as any).__openbim.store.query().refPlanes().map((r: any) => ({ id: r.id, line: r.line, dir: r.dir })));
const plan = async (page: Page) => {
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate(() => {
    const { viewport: v } = (window as any).__openbim;
    v.view.target.set(3000, 1000, 0);
    v.view.halfHeight = 5000;
    v.updateCamera();
  });
};
/** 길이 6 m, 높이 3 m의 벽. 위에서 볼 때 y = 0 */
const wall = (page: Page, extra: object = {}): Promise<string> =>
  page.evaluate((extra) => {
    const { store, app } = (window as any).__openbim;
    const q = store.query();
    const typeId = q.all('type').find((x: any) => x.ifcClass === 'IfcWallType').id;
    return app.run({ command: 'wall.create', args: { typeId, levelId: q.levels()[0].id, lines: [{ a: [0, 0], b: [6000, 0], ...extra }], height: 3000 } }).result.elementIds[0];
  }, extra);
const select = (page: Page, id: string) => page.evaluate((id) => (window as any).__openbim.app.select(id), id);
const recipe = (page: Page, id: string) => page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'element').recipe, id);
const near = (a: number, b: number, tol = 0.02) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThan(tol);

test.beforeEach(async ({ page }) => {
  (page as any).__errors = [];
  page.on('pageerror', (e) => (page as any).__errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && (page as any).__errors.push(m.text()));
  await page.goto('/');
  await plan(page);
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('벽 프로파일: 바깥에서 본 정면에서 고치고, 다시 열고, 되돌린다', async ({ page }) => {
  const id = await wall(page);
  await select(page, id);
  await page.getByTestId('wall-profile').click();
  await expect(page.getByTestId('guide')).toContainText('정면 모양');
  await page.waitForTimeout(500);
  const box = await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.loops);
  expect(box[0]).toHaveLength(4);
  // 윗변을 둘로 나누고 가운데를 올린다 → 박공. 가운데에서 벽 끝 쪽(화면 왼쪽)으로 치우친 꼭대기
  await page.evaluate(() => {
    const sk = (window as any).__openbim.app.sketch;
    sk.session.apply('시험', { ...sk.session.state, loops: [[[0, 0], [6000, 0], [6000, 3000], [2000, 5000], [0, 3000]]] });
    sk.redraw();
  });
  await rb(page, 'finish');
  const r = await recipe(page, id);
  expect(r.profile.height).toBe(3000);
  // 화면의 왼쪽은 벽의 끝점(b)이다: 저장은 시작점에서 잰 거리
  expect(r.profile.outer).toContainEqual([4000, 5000]);
  await expect(page.getByTestId('prop-wall-profile-top')).toContainText('5000');
  await expect(page.getByTestId('prop-height')).toBeVisible();
  // 두 번 눌러 다시 열면 고친 모양이 화면 그대로
  await page.evaluate((id) => (window as any).__openbim.app.enterSketch(id), id);
  const again = await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.loops[0]);
  expect(again.map((v: number[]) => [v[0], v[1]])).toContainEqual([2000, 5000]);
  await rb(page, 'cancel');
  await select(page, id);
  await page.getByTestId('wall-profile-reset').click();
  expect((await recipe(page, id)).profile).toBeUndefined();
});

test('벽 프로파일: 휜 벽은 알리고 열지 않는다', async ({ page }) => {
  const id = await wall(page, { mid: [3000, 1500] });
  await select(page, id);
  await expect(page.getByTestId('wall-profile')).toHaveCount(0);
  await rb(page, 'editModel');
  await expect(page.getByTestId('toast')).toContainText('휜 벽');
});

test('참조 평면: 복사, 이동, 회전, 대칭. 벽의 끝면에 붙는다', async ({ page }) => {
  await wall(page);
  await run(page, 'refPlane.create', { line: [[-2000, 3000, 0], [-2000, 4500, 0]] });
  await click(page, -2000, 3700);
  await expect(page.getByTestId('rb-op-move')).toBeEnabled();
  // 이동: 벽 끝점 근처지만 끝점이 아닌 높이에서 6픽셀 떨어져도 벽의 끝면(x = 0)에 붙는다
  await rb(page, 'op-move');
  await click(page, -2000, 3300);
  await click(page, 0, 3300, 0, 6);
  let r = await refs(page);
  near(r[0]!.line[0]![0]!, 0);
  // 복사: 오브젝트 스냅으로 벽의 반대쪽 끝에
  await rb(page, 'op-copy');
  await click(page, 0, 3300);
  await click(page, 6000, 3300, 0, -5);
  r = await refs(page);
  expect(r).toHaveLength(2);
  near(r.find((x) => x.line[0]![0]! > 100)!.line[0]![0]!, 6000);
  // 회전 90°: 가로로 눕는다
  await rb(page, 'op-rotate');
  await page.keyboard.press('Enter');
  await page.keyboard.type('90');
  await page.keyboard.press('Enter');
  r = await refs(page);
  const turned = r.find((x) => Math.abs(x.line[0]![1]! - x.line[1]![1]!) < 0.02)!;
  near(turned.line[0]![1]!, 3750);
  // 대칭: 옵션의 [복사]가 켜져 있어 하나 늘어난다
  await rb(page, 'op-mirrorDraw');
  await click(page, -1500, 5000);
  await click(page, 5000, 5000);
  expect(await refs(page)).toHaveLength(3);
  expect((await refs(page)).some((x) => Math.abs(x.line[0]![1]! - 6250) < 0.02 && Math.abs(x.line[1]![1]! - 6250) < 0.02)).toBe(true);
});

test('참조 평면을 끌 때도 나란한 면에 붙는다', async ({ page }) => {
  await wall(page);
  await run(page, 'refPlane.create', { line: [[-2000, 3000, 0], [-2000, 4500, 0]] });
  const a = await move(page, -2000, 3700);
  await page.mouse.click(a.x, a.y);
  await page.mouse.down();
  const b = await at(page, 6000, 3700);
  await page.mouse.move((a.x + b.x) / 2, a.y);
  await page.mouse.move(b.x + 7, b.y);
  await page.mouse.up();
  near((await refs(page))[0]!.line[0]![0]!, 6000);
});

test('참조 평면: 정면에서는 높이로 옮기고 회전한다', async ({ page }) => {
  await wall(page);
  await run(page, 'refPlane.create', { line: [[1000, 0, 4000], [5000, 0, 4000]], dir: [0, 1, 0] });
  await page.evaluate(() => {
    const { app, viewport: v } = (window as any).__openbim;
    const q = app.store.query();
    app.openView(q.views().find((x: any) => x.viewType === '3d').id);
    v.stopAnimation();
    v.view.theta = -Math.PI / 2;
    v.view.phi = 0;
    v.view.target.set(3000, 0, 2500);
    v.view.halfHeight = 4000;
    v.updateCamera();
    app.selectRef(q.refPlanes()[0].id);
  });
  await rb(page, 'op-move');
  await click(page, 3000, 0, 4000);
  const q = await at(page, 3000, 0, 3000);
  await page.mouse.move(q.x, q.y + 6);
  await page.mouse.click(q.x, q.y + 6);
  near((await refs(page))[0]!.line[0]![2]!, 3000);
  await rb(page, 'op-rotate');
  await page.keyboard.press('Enter');
  await page.keyboard.type('30');
  await page.keyboard.press('Enter');
  const [r] = await refs(page);
  near(Math.abs(r!.line[1]![2]! - r!.line[0]![2]!), 4000 * Math.sin(Math.PI / 6), 0.05);
  near(Math.abs(r!.dir[1]!), 1);
});

test('숫자 칸에 사칙연산과 괄호를 쓴다', async ({ page }) => {
  const id = await wall(page);
  await select(page, id);
  const h = page.getByTestId('prop-height').locator('input').or(page.locator('input[data-testid="prop-height"]')).first();
  await h.fill('(1200+300)*2 + 600');
  await h.press('Enter');
  expect(await page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'element').params.height, id)).toBe(3600);
  // 도구의 숫자 입력창: 괄호로 시작해도 열리고, 자리마다 셈한다
  await rb(page, 'op-move');
  await click(page, 0, 0);
  await page.keyboard.type('(500+100)*2,900/2');
  await page.keyboard.press('Enter');
  const r = await recipe(page, id);
  expect(r.line.a).toEqual([1200, 450]);
});

test('2D 스케치의 다중 복사: 클릭할 때마다 하나씩', async ({ page }) => {
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-rect');
  await click(page, 0, 0);
  await click(page, 500, 500);
  const count = () => page.evaluate(() => (window as any).__openbim.app.sketch.session.state.loops.length);
  expect(await count()).toBe(1);
  await rb(page, 'tool-modify');
  const [p, q] = [await at(page, -400, -400), await at(page, 900, 900)];
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
  await rb(page, 'sk-op-copy');
  await page.getByTestId('opt-multiple').check();
  await click(page, 0, 0);
  const lines = () => page.evaluate(() => { const s = (window as any).__openbim.app.sketch.session.state; return [...s.loops, ...s.opens].length; });
  for (const [i, x] of [1500, 3000, 4500].entries()) {
    await click(page, x, 0);
    expect(await lines()).toBe(i + 2);
  }
  expect(await count()).toBe(4);
});

test('벽 프로파일: 더블클릭으로 열어 마우스로 박공을 만든다. 창은 그대로 남는다', async ({ page }) => {
  const id = await wall(page);
  await page.evaluate((id) => {
    const { app, store, viewport: v } = (window as any).__openbim;
    const q = store.query();
    const typeId = q.all('type').find((x: any) => x.ifcClass === 'IfcWindowType').id;
    const r = app.run({ command: 'opening.place', args: { typeId, at: [3000, 0], hostId: id } });
    if (!r.ok) throw new Error(JSON.stringify(r));
    app.openView(q.views().find((x: any) => x.viewType === '3d').id);
    v.stopAnimation();
    v.view.theta = Math.PI / 2;
    v.view.phi = 0.2;
    v.view.target.set(3000, 0, 1500);
    v.view.halfHeight = 4000;
    v.updateCamera();
  }, id);
  const p = await at(page, 1000, 200, 2500);
  await page.mouse.dblclick(p.x, p.y);
  await expect(page.getByTestId('guide')).toContainText('정면 모양');
  await page.waitForTimeout(600);
  // 스케치 좌표(바깥에서 본 정면)의 점을 화면 위치로
  const on = (x: number, y: number) => at(page, 6000 - x, 0, y);
  const tap = async (x: number, y: number) => {
    const q = await on(x, y);
    await page.mouse.move(q.x, q.y);
    await page.mouse.click(q.x, q.y);
  };
  // 윗변을 지우고 박공 두 변을 그린다
  await tap(1500, 3000);
  await page.keyboard.press('Delete');
  await rb(page, 'tool-line');
  await tap(0, 3000);
  await tap(3000, 4500);
  await tap(6000, 3000);
  if (process.env.SHOT) await page.screenshot({ path: '/home/claude/out/wall-profile-sketch.png' });
  await rb(page, 'finish');
  const r = await recipe(page, id);
  expect(r.profile.outer).toHaveLength(5);
  const top = r.profile.outer.find((v: number[]) => v[1]! > 4000);
  near(top[0], 3000, 10); // 화면의 픽셀만큼
  near(top[1], 4500, 10);
  await page.evaluate(() => (window as any).__openbim.app.whenDrawn(5000));
  if (process.env.SHOT) {
    await page.waitForTimeout(800);
    await page.screenshot({ path: '/home/claude/out/wall-profile-done.png' });
  }
});
