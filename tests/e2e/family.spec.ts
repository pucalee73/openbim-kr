import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// 문·창 놓기, 속성창, 패밀리 편집기(파라미터·수식·형상·재료), 패밀리 파일

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const openings = (page: Page) => app(page, (o) => { const q = o.store.query(); return q.all('element').filter((e: any) => e.recipe.kind === 'family').map((e: any) => ({ id: e.id, cls: e.ifcClass, at: e.recipe.at, recipe: e.recipe, params: e.params, type: q.typeOf(e.id).name, values: q.typeOf(e.id).values })); });
const wallVolume = (page: Page) => app(page, (o) => { const q = o.store.query(); return q.all('element').filter((e: any) => e.recipe.kind === 'wall').reduce((n: number, e: any) => n + q.derived(e, o.store.registry).volume, 0) / 1e9; });
const at = (page: Page, x: number, y: number, z = 0) => app(page, (o, [x, y, z]) => { const v = o.viewport; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen(x, y, z); return [s.x + r.left, s.y + r.top] as [number, number]; }, [x, y, z]);
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };
const field = async (page: Page, id: string, value: string) => { const f = page.getByTestId(id); await f.fill(value); await f.press('Enter'); };

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await app(page, (o) => {
    const q = o.store.query();
    const typeId = q.all('type').find((x: any) => x.name.startsWith('외벽')).id;
    o.executor.execute({ command: 'wall.create', args: { levelId: q.levels()[0].id, typeId, height: 3000, lines: [{ a: [0, 0], b: [0, 5000] }, { a: [0, 5000], b: [8000, 5000] }, { a: [8000, 5000], b: [8000, 0] }, { a: [8000, 0], b: [0, 0] }] } });
  });
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('평면도에서 창과 문을 놓고, 거리·크기를 고치고, 뒤집고, 되돌린다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await press(page, 'zf');
  const solid = await wallVolume(page);
  await press(page, 'wn');
  await expect(page.getByTestId('rb-window')).toHaveClass(/on/);
  // 벽이 없는 곳에서는 놓이지 않는다
  await page.mouse.click(...(await at(page, 4000, 2500)));
  await expect(page.getByTestId('toast')).toContainText('벽 위에만');
  await page.mouse.move(...(await at(page, 2500, 5000)));
  await expect(page.locator('.lbl')).toHaveCount(2);
  await page.mouse.click(...(await at(page, 2500, 5000)));
  await press(page, 'dr');
  await page.keyboard.press(' ');
  await page.mouse.click(...(await at(page, 6000, 0)));
  await page.keyboard.press('Escape');
  let list = await openings(page);
  expect(list.map((x: any) => x.cls)).toEqual(['IfcWindow', 'IfcDoor']);
  expect(list[1]!.recipe.handFlipped).toBe(true);
  expect(await wallVolume(page)).toBeLessThan(solid - 1);
  expect(await app(page, (o) => o.app.symbols.count)).toBeGreaterThan(5); // 문 열리는 표시
  await page.screenshot({ path: 'test-results/family-plan.png' });

  // 고르면 벽 끝에서의 거리가 보이고, 눌러서 고친다
  await page.mouse.click(...(await at(page, 2500, 5150)));
  await expect(page.getByTestId('prop-family')).toContainText('고정창');
  await page.getByTestId('opening-gap-a').click();
  await field(page, 'num-input', '1000');
  expect((await openings(page))[0]!.at).toEqual([1600, 5000]);
  await field(page, 'prop-sill', '600');
  await field(page, 'prop-fv-W', '2000');
  list = await openings(page);
  expect(list[0]!.params.baseOffset).toBe(600);
  expect(list[0]!.values.W).toBe(2000);
  // 벽보다 넓게는 안 된다
  await field(page, 'prop-fv-W', '20000');
  await expect(page.getByTestId('toast')).toContainText('벽의 끝을 벗어남');
  await expect(page.getByTestId('prop-fv-W')).toHaveValue(/^2,?000/);
  await page.getByTestId('opening-flip-face').click();
  expect((await openings(page))[0]!.recipe.faceFlipped).toBe(true);
  await page.keyboard.press('Control+z');
  expect((await openings(page))[0]!.recipe.faceFlipped).toBeUndefined();
  await page.keyboard.press('Delete');
  expect(await openings(page)).toHaveLength(1);
});

test('패밀리 편집기: 파라미터를 만들어 수식에 쓰고, 재료를 바꾸고, 완료하면 놓은 창이 바뀐다', async ({ page }) => {
  test.setTimeout(120_000);
  const [win] = await app(page, (o) => {
    const q = o.store.query();
    const wall = q.all('element')[3];
    const f = q.families().find((x: any) => x.name === '고정창');
    return [o.executor.execute({ command: 'opening.place', args: { hostId: wall.id, typeId: q.familyTypes(f.id).find((x: any) => x.name.startsWith('1200')).id, at: [4000, 0] } }).result.elementId];
  });
  const steps = await app(page, (o) => o.store.undoStack.length);
  await app(page, (o, id) => o.app.setSelection([id]), win);
  await page.getByTestId('rb-editModel').click();
  await expect(page.getByTestId('fe-title')).toContainText('고정창');
  await expect(page.getByTestId('fe-type')).toHaveValue(/.+/);

  // 새 파라미터: 가로살 높이
  await page.getByTestId('fe-new-name').fill('가로살 높이');
  await page.getByTestId('fe-new-add').click();
  await field(page, 'fe-v-가로살높이', '400');
  // 새 형상에 쓴다
  await page.getByTestId('fe-add-box').click();
  await field(page, 'fe-f-name', '가로살');
  await field(page, 'fe-o-1', '가로살높이 - 20');
  await field(page, 'fe-o-3', '가로살높이 + 20');
  // 틀린 수식은 붉게 남고, 고치면 풀린다
  await field(page, 'fe-f-from', '없는것 / 2');
  await expect(page.getByTestId('fe-note')).toContainText('없는 파라미터: 없는것');
  await expect(page.getByTestId('fe-f-from')).toHaveClass(/bad/);
  await page.getByTestId('fe-finish').click();
  await expect(page.getByTestId('family-editor')).toBeVisible();
  await field(page, 'fe-f-from', '-depth/2');
  await expect(page.getByTestId('fe-note')).toHaveText('');
  await field(page, 'fe-f-to', 'depth/2');
  // 화면의 치수로 폭을
  await page.getByTestId('fe-dim-W').click();
  await field(page, 'fe-num', '1800');
  await expect(page.getByTestId('fe-v-W')).toHaveValue(/^1,?800$/);
  // 수식을 준 값은 읽기만
  await field(page, 'fe-f-가로살높이', 'H * 2/3');
  await expect(page.getByTestId('fe-v-가로살높이')).toHaveText(/^1,?000$/);
  // 재료
  await page.getByTestId('fe-v-frameMat').selectOption({ label: '목재' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/family-editor.png' });
  // 재료 창에서 투명도. 완료하면 프로젝트의 재료도 바뀐다
  await page.getByTestId('fe-mats-glassMat').click();
  await expect(page.getByTestId('mt-transparency-유리')).toHaveValue('70');
  await field(page, 'mt-transparency-유리', '50');
  await page.getByTestId('mt-close').click();
  // 편집기 안의 실행 취소
  await page.getByTestId('fe-undo').click();
  await page.getByTestId('fe-undo').click();
  await expect(page.getByTestId('fe-v-frameMat').locator('option:checked')).toHaveText('PVC 창틀');
  await page.getByTestId('fe-redo').click();
  await page.getByTestId('fe-redo').click();
  await page.getByTestId('fe-finish').click();
  await expect(page.getByTestId('family-editor')).toBeHidden();

  // 프로젝트에는 1단계로
  expect(await app(page, (o) => o.store.undoStack.length)).toBe(steps + 1);
  const got = await app(page, (o, id) => {
    const q = o.store.query();
    const type = q.typeOf(id);
    const f = q.get(type.family, 'family');
    return { w: type.values.W, forms: f.forms.map((x: any) => x.name), mat: q.get(type.values.frameMat, 'material').name, mats: q.materials().filter((m: any) => m.name === '목재').length };
  }, win);
  expect(await app(page, (o) => o.store.query().materials().find((m: any) => m.name === '유리').transparency)).toBe(50);
  expect(got).toEqual({ w: 1800, forms: ['창틀', '유리', '외부 창대', '가로살'], mat: '목재', mats: 1 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/family-project.png' });

  // 취소: 고친 것이 있으면 한 번 더 묻는다
  await page.getByTestId('opening-edit-family').click();
  await field(page, 'fe-v-H', '900');
  await page.getByTestId('fe-cancel').click();
  await expect(page.getByTestId('fe-note')).toContainText('한 번 더');
  await page.getByTestId('fe-cancel').click();
  await expect(page.getByTestId('family-editor')).toBeHidden();
  expect((await openings(page))[0]!.values.H).toBe(1500);
});

test('패밀리 창: 본떠 만들고, 파일로 저장해 새 프로젝트에서 불러오고, 다시 불러오면 바뀐다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('rb-family').click();
  await page.getByTestId('fam-copy-외여닫이문').click();
  await field(page, 'fe-name', '현관문');
  await field(page, 'fe-v-W', '1100');
  await page.getByTestId('fe-finish').click();
  await page.getByTestId('rb-family').click();
  const wait = page.waitForEvent('download');
  await page.getByTestId('fam-save-현관문').click();
  const file = await wait;
  expect(file.suggestedFilename()).toBe('현관문.obf');
  const text = readFileSync((await file.path())!, 'utf8');
  await page.getByTestId('fam-close').click();

  await app(page, (o) => { o.app.savedDoc = o.store.doc; return o.app.newFile(); });
  const doors = () => app(page, (o) => o.store.query().families('door').map((f: any) => f.name));
  expect(await doors()).toEqual(['외여닫이문']);
  const load = async (s: string) => {
    await page.getByTestId('rb-family').click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('fam-load').click();
    await (await chooser).setFiles({ name: '현관문.obf', mimeType: 'application/json', buffer: Buffer.from(s) });
    await page.waitForTimeout(300);
    await page.getByTestId('fam-close').click();
  };
  await load(text);
  expect(await doors()).toEqual(['외여닫이문', '현관문']);
  await load(text.replace('"H": 2100', '"H": 2300'));
  expect(await doors()).toEqual(['외여닫이문', '현관문']);
  expect(await app(page, (o) => { const q = o.store.query(); return q.familyTypes(q.families('door')[1].id).map((x: any) => x.values.H); })).toContain(2300);
  await load('{"format":"다른 것"}');
  await expect(page.getByTestId('toast')).toContainText('패밀리 파일이 아닙니다');
});
