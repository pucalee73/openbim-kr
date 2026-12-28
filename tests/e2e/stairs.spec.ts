import { expect, test, type Page } from '@playwright/test';

// 기본 계단: 놓기, 값 고치기, 평면의 화살표, 되풀이하는 점 편집 (결정사항 2026-12-28 (7))
const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const field = async (page: Page, id: string, value: string) => { const f = page.getByTestId(id); await f.fill(value); await f.press('Enter'); };
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };

test('여러 계단을 놓고 값을 고친다', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  const ids = await app(page, (o) => {
    const q = o.store.query();
    const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const levelId = q.levels()[0].id;
    const place = (n: string, at: number[], values: object, handFlipped = false) => run('component.place', { typeId: q.familyTypes(q.families().find((f: any) => f.name === n).id)[0].id, levelId, at, values, ...(handFlipped ? { handFlipped } : {}) }).elementId;
    return [
      place('곧은 계단', [0, 0], {}), place('ㄱ자 계단', [5000, 0], {}), place('ㄱ자 계단', [8000, 0], { turn: 3, before: 3, W: 900 }, true),
      place('ㄷ자 계단', [2500, 8000], {}), place('ㄷ자 계단', [6500, 8000], { turn: 2 }), place('ㄷ자 계단', [10500, 8000], { gap: 810, mid: 3 }),
    ];
  });
  await app(page, (o) => o.app.whenDrawn(60_000));
  await press(page, 'zf');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/stairs-3d.png' });
  await page.getByTestId('browser-view-레벨 1').click();
  await press(page, 'zf');
  await page.waitForTimeout(800);
  // 오르는 화살표: 곧은 계단 셋, ㄱ자 넷씩, ㄷ자 다섯씩
  expect(await app(page, (o) => o.app.symbols.count)).toBe(3 + 4 * 2 + 5 * 3);
  await page.screenshot({ path: 'test-results/stairs-plan.png' });
  // 속성창에서 단수를 고친다
  await app(page, (o, id) => o.app.select(id), ids[0]);
  // 난간은 왼쪽만 켜져 있고, 속성창에서 오른쪽도 켠다
  await expect(page.getByTestId('prop-fv-railL')).toBeChecked();
  await page.getByTestId('prop-fv-railR').check();
  expect(await app(page, (o, id) => o.store.query().get(id, 'element').recipe.values.railR, ids[0])).toBe(true);
  await expect(page.getByTestId('prop-fv-n')).toContainText('17');
  await field(page, 'prop-fv-steps', '20');
  await expect(page.getByTestId('prop-fv-R')).toContainText('150');
  expect(await app(page, (o, id) => o.store.query().get(id, 'element').recipe.values.steps, ids[0])).toBe(20);
  await page.screenshot({ path: 'test-results/stairs-props.png' });
  expect(errors).toEqual([]);
});

test('패밀리 편집기에서 되풀이하는 점을 고친다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await app(page, (o) => o.app.editFamily(o.store.query().families().find((f: any) => f.name === '곧은 계단').id));
  await expect(page.getByTestId('family-editor')).toBeVisible();
  await page.getByTestId('fe-form-0').click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'test-results/stairs-editor.png' });
  // 계단판의 옆모습: 점 하나, 되풀이하는 점(둘), 점 둘. 개수의 식을 고치면 형상이 따라온다
  await expect(page.getByTestId('fe-o-p1n')).toHaveValue('(n - 1)');
  await field(page, 'fe-o-p1n', 'n - 2');
  await expect(page.getByTestId('fe-o-p1n')).toHaveValue('n - 2');
  await expect(page.getByTestId('fe-note')).toHaveText('');
  await page.getByTestId('fe-o-add').click();
  await expect(page.getByTestId('fe-o-p4x')).toBeVisible();
  await page.getByTestId('fe-o-p4-x').click();
  await page.getByTestId('fe-finish').click();
  await expect(page.getByTestId('family-editor')).toBeHidden();
  const ring = await app(page, (o) => o.store.query().families().find((f: any) => f.name === '곧은 계단').forms[0].outer);
  expect(ring.points.length).toBe(4);
  expect(ring.points[1].repeat).toBe('n - 2');
});
