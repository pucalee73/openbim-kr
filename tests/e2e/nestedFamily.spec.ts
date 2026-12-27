import { expect, test, type Page } from '@playwright/test';

// 패밀리 안의 패밀리: 넣기, 자리와 값 넘겨주기, 다시 불러오기, 완료, 익스플로드 (결정사항 2026-12-27 (9))

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const field = async (page: Page, id: string, value: string) => { const f = page.getByTestId(id); await f.fill(value); await f.press('Enter'); };

test('창 패밀리에 문을 넣고, 크기를 따라가게 하고, 한 겹만 푼다', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  const win = await app(page, (o) => {
    const q = o.store.query();
    const run = (command: string, args: object) => o.executor.execute({ command, args }).result;
    const family = (n: string) => q.families().find((f: any) => f.name === n);
    const typeId = q.all('type').find((x: any) => x.name.startsWith('외벽')).id;
    const wall = run('wall.create', { levelId: q.levels()[0].id, typeId, height: 3000, lines: [{ a: [8000, 0], b: [0, 0] }] }).elementIds[0];
    const ty = run('familyType.create', { familyId: family('고정창').id, name: '3000 × 2400', values: { W: 3000, H: 2400, sill: false } }).typeId;
    const id = run('opening.place', { hostId: wall, typeId: ty, at: [4000, 0], sill: 0 }).elementId;
    o.app.editFamily(family('고정창').id, ty);
    return id;
  });
  await expect(page.getByTestId('family-editor')).toBeVisible();
  // 유리는 문 자리를 비운다
  await page.getByTestId('fe-form-1').click();
  await field(page, 'fe-o-2', 'W/2 - frame - 900');
  // 자기 자신과 개구부는 고를 수 없다
  const options = await page.getByTestId('fe-nest-pick').locator('option').allTextContents();
  expect(options.some((x) => x.startsWith('외여닫이문'))).toBe(true);
  expect(options.some((x) => x.startsWith('고정창') || x.startsWith('개구부'))).toBe(false);
  await page.getByTestId('fe-nest-pick').selectOption({ label: '외여닫이문 : 900 × 2100' });
  await page.getByTestId('fe-nest-add').click();
  await expect(page.getByTestId('fe-nested-0')).toHaveClass(/on/);
  await expect(page.getByTestId('fe-n-family')).toHaveText('외여닫이문');
  await expect(page.getByTestId('fe-n-v-gapCore')).toHaveValue('0');
  await field(page, 'fe-n-x', 'W/2 - frame - 450');
  await field(page, 'fe-n-z', 'frame');
  await field(page, 'fe-n-v-H', 'H - 2*frame');
  // 틀린 수식은 까닭을 알린다
  await field(page, 'fe-n-v-W', '없는것');
  await expect(page.getByTestId('fe-note')).toContainText('없는 파라미터: 없는것');
  await field(page, 'fe-n-v-W', '900');
  await expect(page.getByTestId('fe-note')).toHaveText('');
  await page.getByTestId('fe-n-v-leafMat').selectOption({ label: '= 창틀 재료' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/nested-editor.png' });
  // 복제하고 지우기, 실행 취소
  await page.getByTestId('fe-n-copy').click();
  await expect(page.getByTestId('fe-nested-1')).toBeVisible();
  await page.getByTestId('fe-n-delete').click();
  await expect(page.getByTestId('fe-nested-1')).toHaveCount(0);
  await page.getByTestId('fe-nested-0').click();
  await page.getByTestId('fe-n-reload').click();
  await expect(page.getByTestId('fe-note')).toContainText('원본의 지금 내용');
  await expect(page.getByTestId('fe-n-v-H')).toHaveValue('H - 2*frame');
  await page.getByTestId('fe-finish').click();
  await expect(page.getByTestId('family-editor')).toBeHidden();

  // 놓은 창에 문이 들어 있고, 크기를 고치면 따라간다
  const door = () => app(page, (o, id) => { const q = o.store.query(); const f = q.families().find((x: any) => x.name === '고정창'); return [f.nested[0].name, f.nested[0].values.H, q.get(id, 'element').recipe.kind]; }, win);
  expect(await door()).toEqual(['외여닫이문', 'H - 2*frame', 'family']);
  await app(page, (o, id) => o.app.select(id), win);
  await app(page, (o) => o.app.whenDrawn(20000));
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/nested-model.png' });
  const parts = await app(page, (o, id) => {
    const r = o.executor.execute({ command: 'elements.explode', args: { ids: [id] } });
    const q = o.store.query();
    return r.result.elementIds.map((x: string) => q.get(x, 'element').ifcClass);
  }, win);
  expect(parts.filter((x: string) => x === 'IfcDoor')).toHaveLength(1);
  expect(parts.filter((x: string) => x === 'IfcBuildingElementProxy').length).toBeGreaterThan(1);
  await app(page, (o) => o.app.whenDrawn(20000));
  await page.screenshot({ path: 'test-results/nested-exploded.png' });
  expect(errors).toEqual([]);
});
