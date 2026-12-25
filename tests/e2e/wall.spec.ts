import { expect, test, type Page } from '@playwright/test';

// 벽: 이어 그리기, 직사각형, 뒤집기, 속성창, 유형 편집, 끝점 그립, 구성 필터

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const { viewport: v } = (window as any).__openbim;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number, button: 'left' | 'right' = 'left') => {
  const q = await at(page, x, y);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y, { button });
};
interface Wall { id: string; a: number[]; b: number[]; mid?: number[]; params: any; type: string; y: number[]; x: number[]; height: number }
const walls = (page: Page): Promise<Wall[]> =>
  page.evaluate(() => {
    const { store, app } = (window as any).__openbim;
    const q = store.query();
    return q.all('element').filter((e: any) => e.recipe.kind === 'wall').map((e: any) => {
      const shapes = app.modelView.shapesOf(e.id);
      const r = (v: number) => Math.round(v * 100) / 100;
      const range = (k: number) => { const c = shapes.flatMap((s: any) => s.loop.map((p: any) => p[k])); return [r(Math.min(...c)), r(Math.max(...c))]; };
      return { id: e.id, ...e.recipe.line, params: e.params, type: q.typeOf(e.id).name, x: range(0), y: range(1), height: shapes[0]?.height };
    });
  });
const box = (page: Page) => page.evaluate(() => { const b = (window as any).__openbim.app.modelView.bounds(); return [...b.min.toArray(), ...b.max.toArray()].map((v: number) => Math.round(v)); });
const plan = async (page: Page) => {
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate(() => {
    const { viewport: v } = (window as any).__openbim;
    v.view.target.set(3000, 2000, 0);
    v.view.halfHeight = 5000;
    v.updateCamera();
  });
};
const near = (got: readonly number[], want: readonly number[]) => want.forEach((v, i) => expect(Math.abs(got[i]! - v)).toBeLessThan(0.02));

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await plan(page);
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('이어 그리고 우클릭하면 선마다 벽, 실행 취소 1단계. Esc로 마친다', async ({ page }) => {
  await page.keyboard.press('w');
  await page.keyboard.press('a');
  await expect(page.getByTestId('tab-context')).toHaveText('벽 그리기');
  await expect(page.getByTestId('prop-wall-width')).toContainText('470');
  await expect(page.getByTestId('rb-cancel')).toBeHidden();
  await expect(page.getByTestId('rb-tool-offset')).toBeHidden();
  await click(page, 0, 0);
  await click(page, 0, 4000);
  await click(page, 6000, 4000);
  expect(await walls(page)).toHaveLength(0); // 끝내기 전에는 미리보기만
  await click(page, 6000, 4000, 'right');
  let w = await walls(page);
  expect(w).toHaveLength(2);
  // 시계 방향: 바깥이 왼쪽 위
  near(w.find((x) => x.a[1] === 0)!.x, [-320, 150]);
  near(w.find((x) => x.a[1] === 4000)!.y, [3850, 4320]);
  expect(w[0]!.height).toBe(3000);
  await page.keyboard.press('Control+z');
  expect(await walls(page)).toHaveLength(0);
  await page.keyboard.press('Control+y');
  expect(await walls(page)).toHaveLength(2);
  // 계속 그릴 수 있다. 스페이스바로 뒤집어서 숫자로 길이 넣기
  await page.keyboard.press('Space');
  await expect(page.getByTestId('opt-wall-flip')).toBeChecked();
  await click(page, 1000, 1000);
  const q = await at(page, 3000, 1000);
  await page.mouse.move(q.x, q.y);
  await page.keyboard.type('2500');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  w = await walls(page);
  expect(w).toHaveLength(3);
  const last = w.find((x) => x.a[0] === 1000)!;
  expect(last.b).toEqual([3500, 1000]);
  near(last.y, [680, 1150]);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tab-context')).toBeHidden();
});

test('직사각형은 어느 쪽으로 그려도 바깥이 밖, 상단은 위 레벨', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.run({ command: 'level.create', args: { elevation: 3600 } }));
  await rb(page, 'wall');
  await rb(page, 'tool-rect');
  await click(page, 5000, 4000);
  await click(page, 1000, 0);
  const w = await walls(page);
  expect(w).toHaveLength(4);
  expect(w.every((x) => x.height === 3600)).toBe(true);
  expect(await box(page)).toEqual([680, -320, 0, 5320, 4320, 3600]);
  await rb(page, 'finish');
  expect(await walls(page)).toHaveLength(4);
});

test('원호 벽, 유형과 위치선 고르기', async ({ page }) => {
  await rb(page, 'wall');
  await page.getByTestId('prop-wall-type').selectOption({ label: '내벽 - 콘크리트 200' });
  await page.getByTestId('prop-wall-location').selectOption('finishExterior');
  await rb(page, 'tool-arc');
  await click(page, 0, 0);
  await click(page, 4000, 0);
  await click(page, 2000, 2000);
  await click(page, 2000, 2000, 'right');
  const [w] = await walls(page);
  expect(w!.mid).toBeTruthy();
  expect(w!.type).toBe('내벽 - 콘크리트 200');
  // 바깥면이 반지름 2000 호 위에, 두께 300은 안쪽으로
  const area = await page.evaluate((id) => { const { store } = (window as any).__openbim; const q = store.query(); return q.derived(q.get(id, 'element'), store.registry).footprintArea; }, w!.id);
  const ring = (r0: number, r1: number) => (Math.PI * (r1 * r1 - r0 * r0)) / 2;
  // 빈 자리(각상) 두 곳을 뺀 넓이
  expect(area / (ring(1700, 2000) - ring(1950, 1981) - ring(1719, 1750))).toBeCloseTo(1, 4);
});

test('고른 벽: 끝점 끌기, 뒤집기, 위치선, 상단 구속, 구성 필터', async ({ page }) => {
  await rb(page, 'wall');
  await click(page, 0, 0);
  await click(page, 4000, 0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await click(page, 2000, 0);
  await expect(page.getByTestId('prop-wall-parts')).toContainText('구조 · 내부마감 · 외부마감');
  await expect(page.getByTestId('prop-wall-length')).toContainText('4000');
  await expect(page.getByTestId('rb-editModel')).toBeDisabled();
  // 끝점: 원래 방향으로 붙는다
  const [from, to] = [await at(page, 4000, 0), await at(page, 5500, 30)];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  let [w] = await walls(page);
  expect(w!.b[1]).toBe(0);
  expect(Math.abs(w!.b[0]! - 5500)).toBeLessThanOrEqual(50);
  near(w!.y, [-150, 320]);
  await page.keyboard.press('Space');
  [w] = await walls(page);
  near(w!.y, [-320, 150]);
  // 위치선 기준을 바꿔도 벽은 제자리
  await page.getByTestId('prop-wall-location').selectOption('finishInterior');
  [w] = await walls(page);
  near(w!.y, [-320, 150]);
  expect(w!.a[1]).toBe(150);
  await page.getByTestId('prop-height').fill('2700');
  await page.keyboard.press('Enter');
  expect((await walls(page))[0]!.height).toBe(2700);
  // 구조만 보기: 콘크리트 200만 남는다
  await page.getByTestId('part-structure').click();
  const b = await box(page);
  expect([b[1], b[4]]).toEqual([-100, 100]);
});

test('유형 편집: 두께를 바꾸면 벽이 함께, 복제하면 고른 벽만 새 유형으로', async ({ page }) => {
  await rb(page, 'wall');
  await rb(page, 'tool-rect');
  await click(page, 0, 0);
  await click(page, 4000, 3000);
  await page.keyboard.press('Escape');
  await click(page, 2000, 0);
  await page.getByTestId('wall-edit-type').click();
  await expect(page.getByTestId('wt-thickness-0')).toHaveValue('90');
  await expect(page.getByTestId('wt-info')).toContainText('470');
  await expect(page.getByTestId('wt-delete')).toBeDisabled();
  await page.getByTestId('wt-thickness-2').fill('150');
  await expect(page.getByTestId('wt-info')).toContainText('520');
  await page.getByTestId('wt-ok').click();
  await expect(page.getByTestId('wall-type-dialog')).toHaveCount(0);
  expect(await box(page)).toEqual([-370, -370, 0, 4370, 3370, 3000]);

  await page.getByTestId('wall-edit-type').click();
  await page.getByTestId('wt-duplicate').click();
  await page.getByTestId('wt-remove-0').click(); // 벽돌 빼기
  await page.getByTestId('wt-name').fill('외단열');
  await page.getByTestId('wt-ok').click();
  expect((await walls(page)).map((x) => x.type).sort()).toEqual(['외단열', ...Array(3).fill('외벽 - 벽돌 90 + 단열재 100 + 콘크리트 200')].sort());
  await expect(page.getByTestId('prop-wall-width')).toContainText('430');
  // 이름을 비우면 저장할 수 없다
  await page.getByTestId('wall-edit-type').click();
  await page.getByTestId('wt-name').fill(' ');
  await expect(page.getByTestId('wt-ok')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('wall-type-dialog')).toHaveCount(0);
});

test('선 선택: 있는 모서리를 골라 벽 만들기. 옆에서 보는 뷰에서는 그리지 않는다', async ({ page }) => {
  await page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    app.run({ command: 'extrusion.create', args: { levelId: store.query().levels()[0].id, profile: [[0, 0], [5000, 0], [5000, 3000], [0, 3000]], height: 100 } });
  });
  await rb(page, 'wall');
  await rb(page, 'tool-pick');
  await click(page, 2500, 0);
  const [w] = await walls(page);
  expect([w!.a, w!.b].sort((p, q) => p[0]! - q[0]!)).toEqual([[0, 0], [5000, 0]]);
  await page.keyboard.press('Escape');
  await page.getByTestId('browser-view-정면도').click();
  await rb(page, 'wall');
  await expect(page.getByTestId('tab-context')).toBeHidden();
});
