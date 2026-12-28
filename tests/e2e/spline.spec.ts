import { expect, test, type Page } from '@playwright/test';

// 스플라인: 인플레이스 단면에 통과점 스플라인을 그리고, 점을 끌고, 더하고, 빼고, 다시 연다 (결정사항 2026-12-28 (11))

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const typeValue = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
const at = (page: Page, x: number, y: number) =>
  app(page, (o, p) => { const v = o.viewport; const r = v.canvas.getBoundingClientRect(); const q = v.toScreen(p[0], p[1], 0); return { x: r.left + q.x, y: r.top + q.y }; }, [x, y]);
const click = async (page: Page, x: number, y: number, button: 'left' | 'right' = 'left') => {
  const p = await at(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y, { button });
};
const state = (page: Page) => app(page, (o) => { const s = o.app.sketch.session.state; return { loops: s.loops, opens: s.opens, chain: s.chain, spline: s.spline }; });
const top = (page: Page) => app(page, (o) => { Object.assign(o.viewport.view, { theta: -Math.PI / 2, phi: Math.PI / 2 - 1e-4, halfHeight: 2600 }); o.viewport.view.target.set(2000, 1000, 0); o.viewport.updateCamera(); });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await top(page);
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('매끄럽게 닫힌 곡선을 그려 압출하고, 다시 열어 점을 끌고 더하고 뺀다', async ({ page }) => {
  test.setTimeout(90_000);
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-spline');
  for (const [x, y] of [[0, 0], [3000, -300], [4000, 1500], [1500, 2500]] as const) await click(page, x, y);
  expect((await state(page)).spline).toHaveLength(3);
  // 그리는 중의 실행 취소는 점 하나씩
  await page.keyboard.press('Control+z');
  expect((await state(page)).spline).toHaveLength(2);
  await page.keyboard.press('Control+y');
  const start = await at(page, 0, 0);
  await page.mouse.move(start.x, start.y);
  await page.screenshot({ path: 'test-results/spline-draw.png' });
  await click(page, 0, 0);
  await expect(page.getByTestId('toast')).toContainText('루프');
  expect((await state(page)).loops).toEqual([[[0, 0, 0, { points: [[3000, -300], [4000, 1500], [1500, 2500]], closed: true }]]]);

  // 점 끌기
  await rb(page, 'tool-modify');
  const [a, b] = [await at(page, 4000, 1500), await at(page, 4400, 1800)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.up();
  expect((await state(page)).loops[0][0][3].points[1]).toEqual([4400, 1800]);
  // 숫자로 옮기기
  await click(page, 4400, 1800);
  await typeValue(page, '4200,1600');
  expect((await state(page)).loops[0][0][3].points[1]).toEqual([4200, 1600]);
  await page.screenshot({ path: 'test-results/spline-edit.png' });
  // 선 분할은 점을 더한다
  await rb(page, 'tool-split');
  const near = await app(page, (o) => { const sk = o.app.sketch; const p = sk.edgePts({ set: 'loops', i: 0, ei: 0 }); return p[Math.floor(p.length * 0.12)]; });
  await click(page, near[0], near[1]);
  await expect(page.getByTestId('toast')).toContainText('점을 더했습니다');
  expect((await state(page)).loops[0][0][3].points).toHaveLength(4);
  // Delete는 그 점만 뺀다
  await rb(page, 'tool-modify');
  const added = (await state(page)).loops[0][0][3].points[0];
  await click(page, added[0], added[1]);
  await page.keyboard.press('Delete');
  expect((await state(page)).loops[0][0][3].points).toEqual([[3000, -300], [4200, 1600], [1500, 2500]]);
  // 간격띄우기는 까닭을 알린다
  await rb(page, 'tool-offset');
  await click(page, near[0], near[1]);
  await expect(page.getByTestId('toast')).toContainText('띄울 수 없습니다');

  await rb(page, 'finish');
  await rb(page, 'ip-finish');
  const recipe = () => app(page, (o) => o.store.query().all('element')[0].recipe.forms[0]);
  expect((await recipe()).profile).toMatchObject({ outer: [[0, 0]], splines: [{ edge: 0, closed: true }] });
  await app(page, (o) => { o.app.select(null); Object.assign(o.viewport.view, { theta: -Math.PI / 4, phi: 0.6 }); o.viewport.updateCamera(); });
  await page.screenshot({ path: 'test-results/spline-solid.png' });

  // 다시 열면 스플라인 하나로 돌아온다. 옆으로 옮겨도 그대로
  const id = await app(page, (o) => o.store.query().all('element')[0].id);
  await app(page, (o, id) => o.executor.execute({ command: 'elements.move', args: { ids: [id], delta: [100, 0, 0] } }), id);
  expect((await recipe()).profile.splines[0].points[0]).toEqual([3100, -300]);
  await app(page, (o, id) => o.app.select(id), id);
  await rb(page, 'editModel');
  await app(page, (o) => { o.app.inPlace.select(o.app.inPlace.forms[0].id); o.app.refresh(); });
  // 윗면 그립으로 높이만 바꿔도 곡선은 그대로
  expect(await app(page, (o) => { const ip = o.app.inPlace; const s = ip.shapeOf(ip.forms[0].id); return ip.applyShape(ip.forms[0].id, { ...s, height: 1234 }); })).toBe(true);
  expect(await app(page, (o) => [o.app.inPlace.forms[0].end, o.app.inPlace.forms[0].profile.splines.length])).toEqual([1234, 1]);
  await rb(page, 'ip-editForm');
  expect((await state(page)).loops[0]).toHaveLength(1);
});

test('직선에 이어 그리고, Enter 뒤에 직선으로 닫는다. 이웃한 면을 그립으로 밀어도 곡선이 남는다', async ({ page }) => {
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  await rb(page, 'tool-line');
  await typeValue(page, '0,2000');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,0');
  await typeValue(page, '4000,2000');
  await page.keyboard.press('s');
  await page.keyboard.press('p');
  await typeValue(page, '3000,2600');
  await typeValue(page, '1000,1800');
  await typeValue(page, '0,2000'); // 시작점 = 닫힘
  let s = await state(page);
  expect(s.loops).toEqual([[[0, 2000], [0, 0], [4000, 0], [4000, 2000, 0, { points: [[3000, 2600], [1000, 1800]] }]]]);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Enter'); // 여기서 곡선을 끝내고
  s = await state(page);
  expect([s.chain.length, s.spline.length]).toEqual([5, 0]);
  await rb(page, 'tool-line');
  await typeValue(page, '0,2000'); // 직선으로 닫는다
  expect((await state(page)).loops[0]).toHaveLength(5);
  await rb(page, 'finish');
  // 앞면(y = 0)을 밀어도 뒤의 곡선은 스플라인으로 남는다
  const ok = await app(page, (o) => {
    const ip = o.app.inPlace;
    const id = ip.forms[0].id;
    const shape = ip.shapeOf(id);
    return ip.applyShape(id, { ...shape, loop: shape.loop.map((v: number[]) => (v[1] === 0 ? [v[0], -500, ...v.slice(2)] : v)) });
  });
  expect(ok).toBe(true);
  expect(await app(page, (o) => o.app.inPlace.forms[0].profile)).toMatchObject({ outer: expect.arrayContaining([[0, -500], [4000, -500]]), splines: [{ points: [[3000, 2600]] }] });
  await rb(page, 'ip-cancel');
});

test('우클릭으로 끝낸 곡선은 열린 선, 통째로 끌면 모양 그대로. 바닥·벽·경로 스케치에는 없다', async ({ page }) => {
  await rb(page, 'inPlace');
  await rb(page, 'ip-void');
  await rb(page, 'tool-spline');
  for (const [x, y] of [[0, 0], [1500, 900], [3000, 0]] as const) await click(page, x, y);
  await click(page, 3000, 500, 'right');
  expect((await state(page)).opens).toEqual([[[0, 0, 0, { points: [[1500, 900]] }], [3000, 0]]]);
  await rb(page, 'tool-modify');
  const p = await app(page, (o) => { const l = o.app.sketch.edgePts({ set: 'opens', i: 0, ei: 0 }); return l[Math.floor(l.length / 4)]; });
  const [a, b] = [await at(page, p[0], p[1]), await at(page, p[0], p[1] + 1000)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  expect((await state(page)).opens).toEqual([[[0, 1000, 0, { points: [[1500, 1900]] }], [3000, 1000]]]);
  await rb(page, 'cancel');
  await rb(page, 'ip-sweep');
  await expect(page.getByTestId('rb-tool-line')).toBeVisible();
  await expect(page.getByTestId('rb-tool-spline')).toBeHidden();
  await rb(page, 'cancel');
  await rb(page, 'ip-cancel');
  await page.keyboard.press('s');
  await page.keyboard.press('b');
  await expect(page.getByTestId('rb-tool-line')).toBeVisible();
  await expect(page.getByTestId('rb-tool-spline')).toBeHidden();
  await page.keyboard.press('s');
  await page.keyboard.press('p');
  await expect(page.getByTestId('toast')).toContainText('인플레이스');
});
