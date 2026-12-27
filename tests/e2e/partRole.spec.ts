import { expect, test, type Page } from '@playwright/test';

// 구성(구조·내부마감·외부마감·구분없음): 속성창, 솔리드마다, 뷰 필터

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();
const at = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => {
    const { viewport: v } = (window as any).__openbim;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z] as const);
const click = async (page: Page, x: number, y: number, z = 0, modifiers: ('Control')[] = []) => {
  const q = await at(page, x, y, z);
  await page.mouse.move(q.x, q.y);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(q.x, q.y);
  for (const m of modifiers) await page.keyboard.up(m);
};
const run = (page: Page, command: string, args: object) =>
  page.evaluate(([command, args]) => {
    const { app } = (window as any).__openbim;
    const r = app.run({ command, args });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.result?.elementId as string;
  }, [command, args] as const);
const level = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().levels()[0].id as string);
const rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const ready = (page: Page) => page.waitForFunction(() => !(window as any).__openbim.app.modelView.busy, null, { timeout: 60_000 });
const visible = (page: Page) => page.evaluate(() => (window as any).__openbim.app.modelView.ids().length);
const box = (page: Page) => page.evaluate(() => { const b = (window as any).__openbim.app.modelView.bounds(); return [...b.min.toArray(), ...b.max.toArray()].map((v: number) => Math.round(v)); });
const selection = (page: Page) => page.evaluate(() => (window as any).__openbim.app.selection.length);
const element = (page: Page, id: string) => page.evaluate((id) => JSON.parse(JSON.stringify((window as any).__openbim.store.doc.entities[id])), id);
/** 벽: 구조 200 + 외부마감 100 + 내부마감 20, 창 보이드 */
const wall = [
  { profile: rect(0, 0, 4000, 200), end: 3000 },
  { profile: rect(0, -100, 4000, 0), end: 3000, part: 'exterior' },
  { profile: rect(0, 200, 4000, 220), end: 2400, part: 'interior' },
  { void: true, profile: rect(1000, -500, 2000, 500), start: 900, end: 2100 },
];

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

test('창호·가구·사이트·안투라지: 창은 저절로 창호이고, 나머지는 속성창에서 정해 필터로 본다', async ({ page }) => {
  const levelId = await level(page);
  const typeId = await page.evaluate(() => (window as any).__openbim.store.query().all('type').find((x: any) => x.name.startsWith('외벽')).id as string);
  const walls = await page.evaluate(([levelId, typeId]) => (window as any).__openbim.app.run({ command: 'wall.create', args: { levelId, typeId, height: 3000, lines: [{ a: [6000, 0], b: [0, 0] }] } }).result.elementIds as string[], [levelId, typeId] as const);
  const win = await page.evaluate(() => { const q = (window as any).__openbim.store.query(); return q.familyTypes(q.families().find((x: any) => x.name === '두 칸 창').id)[0].id as string; });
  await run(page, 'opening.place', { hostId: walls[0], typeId: win, at: [3000, 0] });
  const parts: [string, number][] = [['furniture', 1500], ['site', 3000], ['entourage', 4500]];
  for (const [part, x] of parts) {
    await run(page, 'extrusion.create', { levelId, profile: rect(x, 2000, x + 600, 2600), height: 700 });
    await page.evaluate(() => { const { app, store } = (window as any).__openbim; app.setSelection([store.query().all('element').at(-1).id]); });
    await page.getByTestId('prop-part').selectOption(part);
  }
  await ready(page);
  await page.evaluate(() => { const { app } = (window as any).__openbim; app.setSelection([]); app.viewport.fit?.(); });
  await page.screenshot({ path: 'test-results/part-roles.png' });
  const y = async (): Promise<number[]> => { const b = await box(page); return [b[1]!, b[4]!]; };
  await page.getByTestId('part-fenestration').click();
  expect(await visible(page)).toBe(1);
  expect((await y())[1]).toBeLessThan(500);
  await page.screenshot({ path: 'test-results/part-fenestration.png' });
  await page.getByTestId('part-fenestration').click();
  for (const [part, x] of parts) {
    await page.getByTestId(`part-${part}`).click();
    expect(await visible(page)).toBe(1);
    expect((await box(page))[0]).toBe(x);
    await page.getByTestId(`part-${part}`).click();
  }
  await page.getByTestId('part-structure').click();
  expect(await visible(page)).toBe(1); // 벽의 구조만. 창틀은 빠진다
});

test('속성창에서 구성을 정하고(여러 개도), 필터로 구조만 보기 → 저장은 뷰마다', async ({ page }) => {
  const levelId = await level(page);
  const a = await run(page, 'extrusion.create', { levelId, profile: rect(0, 0, 600, 600), height: 3000 });
  const b = await run(page, 'extrusion.create', { levelId, profile: rect(3000, 0, 3600, 600), height: 3000 });
  await run(page, 'extrusion.create', { levelId, profile: rect(6000, 0, 6600, 600), height: 1000 });
  await page.getByTestId('browser-view-레벨 1').click();
  await click(page, 300, 300);
  await expect(page.getByTestId('prop-part')).toHaveValue('none');
  await page.getByTestId('prop-part').selectOption('structure');
  await click(page, 3300, 300, 0, ['Control']);
  expect(await selection(page)).toBe(2);
  await expect(page.getByTestId('prop-part')).toHaveValue(''); // 여러 값
  await page.getByTestId('prop-part').selectOption('exterior');
  expect([(await element(page, a)).params.part, (await element(page, b)).params.part]).toEqual(['exterior', 'exterior']);
  await page.keyboard.press('Control+z');
  expect((await element(page, a)).params.part).toBe('structure');

  // 필터: 하나를 누르면 그것만. 가려진 것은 선택에서 빠지고 클릭되지 않는다
  await page.getByTestId('part-structure').click();
  expect(await visible(page)).toBe(1);
  expect(await selection(page)).toBe(1);
  await expect(page.getByTestId('toast')).toContainText('선택에서 뺐습니다');
  await click(page, 3300, 300);
  expect(await selection(page)).toBe(0);
  await page.getByTestId('part-none').click(); // 더하기
  expect(await visible(page)).toBe(3);
  await page.getByTestId('part-structure').click(); // 빼기
  expect(await visible(page)).toBe(2);
  await page.getByTestId('part-dim').click();
  await page.getByTestId('part-structure').click();
  // 다른 뷰는 그대로 모두 보이고, 돌아오면 필터가 남아 있다
  await page.getByTestId('browser-view-3D 뷰').click();
  await expect(page.getByTestId('part-all')).toHaveClass(/on/);
  expect(await visible(page)).toBe(3);
  await page.getByTestId('browser-view-레벨 1').click();
  await expect(page.getByTestId('part-structure')).toHaveClass(/on/);
  await expect(page.getByTestId('part-dim')).toHaveClass(/on/);
  await page.getByTestId('part-all').click();
  await expect(page.getByTestId('part-dim')).toBeHidden();
});

test('필터를 켠 뷰에서 그리면 보이는 구성으로 만들어진다', async ({ page }) => {
  await page.getByTestId('part-structure').click();
  await rb(page, 'inPlace');
  await rb(page, 'ip-solid');
  for (const s of ['0,0', '2000,1000']) {
    await page.keyboard.type(s);
    await page.keyboard.press('Enter');
  }
  await rb(page, 'finish');
  await rb(page, 'ip-finish');
  await expect(page.getByTestId('prop-part')).toHaveValue('structure');
  expect(await visible(page)).toBe(1);
  // 고른 요소를 가려진 구성으로 바꾸면 사라지고 알려 준다
  await page.getByTestId('prop-part').selectOption('interior');
  expect(await visible(page)).toBe(0);
  await expect(page.getByTestId('toast')).toContainText('1개를 선택에서 뺐습니다');
});

test('섞인 인플레이스: 구성별 체적, 구조만 보면 구조 부분만 남고 스냅·모서리도 그것만', async ({ page }) => {
  test.setTimeout(90_000);
  const levelId = await level(page);
  const id = await run(page, 'inPlace.create', { levelId, forms: wall, part: 'structure' });
  await ready(page);
  expect(await box(page)).toEqual([0, -100, 0, 4000, 220, 3000]);
  await page.evaluate((id) => (window as any).__openbim.app.select(id), id);
  await expect(page.getByTestId('prop-volume-structure')).toContainText('2.1600');
  await expect(page.getByTestId('prop-volume-exterior')).toContainText('1.0800');
  await expect(page.getByTestId('prop-volume-interior')).toContainText('0.1680');
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.theta = -1; v.view.phi = 0.5; v.fit(); });
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/part-all.png' });
  await page.getByTestId('part-structure').click();
  expect(await selection(page)).toBe(1); // 구조가 보이므로 선택은 그대로
  expect(await box(page)).toEqual([0, 0, 0, 4000, 200, 3000]);
  const ys = await page.evaluate((id) => [...new Set((window as any).__openbim.app.modelView.edgesOf(id).flatMap((e: any) => e.pts.map((p: number[]) => Math.round(p[1]!))))].sort((a: any, b: any) => a - b), id);
  expect(ys).toEqual([0, 200]);
  await page.getByTestId('part-dim').click();
  await page.evaluate(() => (window as any).__openbim.app.select(null));
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/part-dim.png' });
  // 모델을 고쳐도 필터가 이어진다
  await run(page, 'elements.move', { ids: [id], delta: [0, 1000] });
  await ready(page);
  expect(await box(page)).toEqual([0, 1000, 0, 4000, 1200, 3000]);
});

test('인플레이스 편집: 솔리드마다 구성, 구성을 정한 보이드, 구조만 보며 편집', async ({ page }) => {
  test.setTimeout(90_000);
  const levelId = await level(page);
  const id = await run(page, 'inPlace.create', { levelId, forms: wall.map(({ part: _p, ...f }: any) => f), part: 'structure' });
  await ready(page);
  await page.evaluate((id) => (window as any).__openbim.app.enterInPlace(id), id);
  await expect(page.getByTestId('prop-ip-part')).toContainText('구조');
  const pick = (i: number) => page.evaluate((i) => { const { app } = (window as any).__openbim; app.inPlace.select(app.inPlace.forms[i].id); app.refresh(); }, i);
  await pick(1);
  await expect(page.getByTestId('prop-form-part')).toHaveValue('');
  await expect(page.getByTestId('prop-form-part')).toContainText('요소를 따름 (구조)');
  await page.getByTestId('prop-form-part').selectOption('exterior');
  await pick(2);
  await page.getByTestId('prop-form-part').selectOption('interior');
  await expect(page.getByTestId('prop-ip-volume-exterior')).toContainText('1.0800');
  await pick(3);
  await expect(page.getByTestId('prop-form-part')).toContainText('모두 자르기');
  await page.getByTestId('prop-form-part').selectOption({ label: '외부마감만 자르기' });
  await expect(page.getByTestId('prop-ip-volume-structure')).toContainText('2.4000');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('prop-ip-volume-structure')).toContainText('2.1600');
  // 구조만: 마감 솔리드는 고를 수 없고 결과도 구조만
  await page.getByTestId('part-structure').click();
  const seen = () => page.evaluate(() => { const ip = (window as any).__openbim.app.inPlace; ip.resultMesh().geometry.computeBoundingBox(); const b = ip.resultMesh().geometry.boundingBox; return [ip.pickMeshes.length, Math.round(b.min.y), Math.round(b.max.y)]; });
  await expect.poll(seen).toEqual([2, 0, 200]);
  await page.getByTestId('part-all').click();
  await expect.poll(seen).toEqual([4, -100, 220]);
  // 외부마감만 켜고 새 솔리드를 그리면 외부마감으로
  await page.getByTestId('part-exterior').click();
  await page.evaluate(() => { const { app } = (window as any).__openbim; app.inPlace.addForms([{ profile: { outer: [[0, -200], [500, -200], [500, -100], [0, -100]] }, start: 0, end: 500 }]); });
  await rb(page, 'ip-finish');
  await ready(page);
  const el = await element(page, id);
  expect(el.recipe.forms.map((f: any) => f.part ?? null)).toEqual([null, 'exterior', 'interior', null, 'exterior']);
});

test('구분을 더해 요소에 주고 필터로 본다. 이름을 고치고, 한도까지 채워도 막대가 두 줄 안에 든다', async ({ page }) => {
  const levelId = await level(page);
  const a = await run(page, 'extrusion.create', { levelId, profile: rect(0, 0, 600, 600), height: 3000 });
  await run(page, 'extrusion.create', { levelId, profile: rect(3000, 0, 3600, 600), height: 3000 });
  const custom = () => page.evaluate(() => (window as any).__openbim.store.query().all('part').map((p: any) => ({ id: p.id, name: p.name })) as { id: string; name: string }[]);
  await page.getByTestId('part-add').click();
  await expect(page.getByTestId('pt-new')).toBeFocused();
  await page.keyboard.type('mep');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('pt-count')).toContainText('1 / 8');
  await page.getByTestId('pt-name-mep').fill('설비');
  await page.getByTestId('pt-name-mep').press('Enter');
  await page.getByTestId('pt-new').fill('구조'); // 기본 구분과 같은 이름
  await page.getByTestId('pt-add').click();
  await expect(page.getByTestId('pt-error')).toContainText('같은 이름');
  expect(await custom()).toEqual([{ id: expect.any(String), name: '설비' }]);
  await page.screenshot({ path: 'test-results/part-dialog.png' });
  await page.getByTestId('pt-close').click();
  const id = (await custom())[0]!.id;
  await page.evaluate((a) => (window as any).__openbim.app.setSelection([a]), a);
  await page.getByTestId('prop-part').selectOption({ label: '설비' });
  await page.getByTestId(`part-${id}`).click();
  expect(await visible(page)).toBe(1);
  // 쓰는 구분은 지울 수 없다
  await page.getByTestId('part-add').click();
  await expect(page.getByTestId('pt-delete-설비')).toBeDisabled();
  for (const n of ['임시', ...Array.from({ length: 6 }, (_, i) => `아주아주긴이름이다${i}`)]) {
    await page.getByTestId('pt-new').fill(n);
    await page.getByTestId('pt-add').click();
  }
  await expect(page.getByTestId('pt-new')).toBeDisabled();
  await page.getByTestId('pt-delete-임시').click();
  await expect(page.getByTestId('pt-new')).toBeEnabled();
  await page.getByTestId('pt-new').fill('열글자까지되는이름임');
  await page.getByTestId('pt-new').press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('part-dialog')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/part-full.png' });
  const bar = await page.evaluate(() => { const b = document.querySelector('.view-bar')!; return { h: b.getBoundingClientRect().height, over: b.scrollWidth - b.clientWidth }; });
  expect(bar.h).toBeLessThan(60);
  expect(bar.over).toBeLessThanOrEqual(0);
});
