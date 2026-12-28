import { expect, test, type Page } from '@playwright/test';

// 구성요소(바닥 위에 놓는 패밀리): 놓기, 속성창, 새로 만들기, 되풀이와 경로, 층 높이 (결정사항 2026-12-27 (10))

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const field = async (page: Page, id: string, value: string) => { const f = page.getByTestId(id); await f.fill(value); await f.press('Enter'); };
const at = (page: Page, x: number, y: number, z = 0) => app(page, (o, [x, y, z]) => { const v = o.viewport; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen(x, y, z); return [s.x + r.left, s.y + r.top] as [number, number]; }, [x, y, z]);
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };
const items = (page: Page) => app(page, (o) => { const q = o.store.query(); return q.all('element').filter((e: any) => e.recipe.kind === 'family').map((e: any) => ({ id: e.id, cls: e.ifcClass, ...e.recipe, z: e.params.baseOffset ?? 0, type: q.typeOf(e.id).name })); });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await app(page, (o) => {
    const q = o.store.query();
    const run = (command: string, args: object) => o.executor.execute({ command, args });
    const typeId = q.all('type').find((x: any) => x.ifcClass === 'IfcSlabType').id;
    const r = run('floor.create', { levelId: q.levels()[0].id, typeId, profiles: [{ profile: [[0, 0], [8000, 0], [8000, 5000], [0, 5000]] }] });
    if (!r.ok) throw new Error(JSON.stringify(r));
  });
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('책장과 난간을 놓고, 돌리고, 길이를 바꾸고, 되돌린다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await press(page, 'zf');
  await page.getByTestId('rb-component').click();
  await expect(page.getByTestId('rb-component')).toHaveClass(/on/);
  await page.mouse.move(...(await at(page, 2000, 4000)));
  await page.keyboard.press(' ');
  await expect(page.getByTestId('prop-angle')).toHaveValue(/^90/);
  await page.getByTestId('component-turn').click();
  await page.mouse.click(...(await at(page, 2000, 4000)));
  await page.getByTestId('prop-component-type').selectOption({ label: '기본 1200' });
  await field(page, 'prop-angle', '0');
  await page.mouse.click(...(await at(page, 5000, 1000)));
  await page.keyboard.press('Escape');
  let list = await items(page);
  expect(list.map((x: any) => [x.cls, x.type, x.angle ?? 0])).toEqual([['IfcFurniture', '800 × 1800', 180], ['IfcRailing', '기본 1200', 0]]);
  expect(list[0]!.at).toEqual([2000, 4000]);
  // 고른 뒤에 길이와 오르는 높이
  await app(page, (o, id) => o.app.select(id), list[1]!.id);
  await expect(page.getByTestId('prop-family')).toContainText('난간');
  await field(page, 'prop-fv-W', '3000');
  await field(page, 'prop-fv-up', '1500');
  await field(page, 'prop-fv-ext', '300');
  await field(page, 'prop-offset', '20');
  await page.keyboard.press(' ');
  list = await items(page);
  expect(list[1]).toMatchObject({ values: { W: 3000, up: 1500, ext: 300 }, z: 20, angle: 90 });
  await press(page, 'cm');
  await expect(page.getByTestId('rb-component')).toHaveClass(/on/);
  await page.keyboard.press('Escape');
  for (let i = 0; i < 7; i++) await page.keyboard.press('Control+z');
  expect(await items(page)).toHaveLength(0);
});

test('새 패밀리를 처음부터: 되풀이하는 단과 층 높이로 곧은 계단을 만들고 손잡이를 붙인다', async ({ page }) => {
  test.setTimeout(120_000);
  await page.getByTestId('rb-family').click();
  await page.getByTestId('fam-new-category').selectOption('stair');
  await page.getByTestId('fam-new').click();
  await expect(page.getByTestId('fe-title')).toContainText('계단');
  await field(page, 'fe-name', '손수 만든 계단');
  await field(page, 'fe-v-W', '1200');
  for (const [name, type, value, formula] of [['디딤판', 'length', '280', ''], ['단수', 'number', '1', 'ceil(levelH / 175)'], ['단높이', 'length', '100', 'levelH / 단수']] as const) {
    await page.getByTestId('fe-new-name').fill(name);
    await page.getByTestId('fe-new-type').selectOption(type);
    await page.getByTestId('fe-new-add').click();
    await field(page, `fe-v-${name}`, value);
    if (formula) await field(page, `fe-f-${name}`, formula);
  }
  await field(page, 'fe-f-H', 'levelH');
  await expect(page.getByTestId('fe-v-단수')).toHaveText('18');
  await page.getByTestId('fe-form-0').click();
  await page.getByTestId('fe-f-plane').selectOption('side');
  await field(page, 'fe-f-repeat-count', '단수 - 1');
  // 왼쪽만 먼저 옮기면 오른쪽보다 커져 거부된다. 붉게 남아 있다가 오른쪽까지 맞으면 함께 들어간다
  await field(page, 'fe-o-0', 'i*디딤판');
  await expect(page.getByTestId('fe-o-0')).toHaveClass(/bad/);
  await field(page, 'fe-f-name', '단');
  await expect(page.getByTestId('fe-o-0')).toHaveClass(/bad/);
  await expect(page.getByTestId('fe-o-0')).toHaveValue('i*디딤판');
  await field(page, 'fe-o-2', '(i + 1)*디딤판');
  await expect(page.getByTestId('fe-o-0')).not.toHaveClass(/bad/);
  await expect(page.getByTestId('fe-o-0')).toHaveValue('i*디딤판');
  await field(page, 'fe-o-3', '(i + 1)*단높이');
  await field(page, 'fe-f-from', '-W/2');
  await field(page, 'fe-f-to', 'W/2');
  await expect(page.getByTestId('fe-note')).toHaveText('');
  // 견본 층 높이를 바꾸면 단수가 따라간다
  await field(page, 'fe-level-h', '3500');
  await expect(page.getByTestId('fe-v-단수')).toHaveText('20');
  await field(page, 'fe-level-h', '3000');
  // 손잡이: 경로
  await page.getByTestId('fe-add-path').click();
  await field(page, 'fe-path-0-0', '-W/2 + 50');
  await field(page, 'fe-path-0-2', '단높이 + 900');
  await field(page, 'fe-path-1-0', '-W/2 + 50');
  await field(page, 'fe-path-1-1', '(단수 - 2)*디딤판');
  await field(page, 'fe-path-1-2', '(단수 - 1)*단높이 + 900');
  await page.getByTestId('fe-path-add').click();
  await field(page, 'fe-path-2-1', '(단수 - 1)*디딤판 + 300');
  await field(page, 'fe-path-2-2', '(단수 - 1)*단높이 + 900');
  await expect(page.getByTestId('fe-note')).toHaveText('');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'test-results/component-editor.png' });
  await page.getByTestId('fe-finish').click();
  await expect(page.getByTestId('family-editor')).toBeHidden();
  // 프로젝트에 놓으면 층 높이를 읽는다
  const count = await app(page, (o) => {
    const q = o.store.query();
    const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const family = (n: string) => q.families().find((f: any) => f.name === n);
    const ty = (n: string, i = 0) => q.familyTypes(family(n).id)[i].id;
    const levelId = q.levels()[0].id;
    const place = (n: string, at: number[], more: object = {}, i = 0) => run('component.place', { typeId: ty(n, i), levelId, at, ...more }).elementId;
    place('손수 만든 계단', [7300, 200]);
    for (const [x, i] of [[900, 0], [2150, 1]] as const) place('책장', [x, 4800], {}, i);
    place('난간', [3000, 100], { values: { W: 4000 } });
    place('난간', [3500, 2000], { values: { W: 2500, up: 1500, ext: 300 } });
    return o.store.query().all('element').length;
  });
  expect(count).toBe(6);
  await app(page, (o) => o.app.whenDrawn(30000));
  await press(page, 'zf');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/component-3d.png' });
});
