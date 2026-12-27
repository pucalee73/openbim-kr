import { expect, test, type Page } from '@playwright/test';
import { create } from 'openskp';
import { planDxf } from '../fixtures/planDxf';

// 요소 숨기기(HH)·분리(HI)·다시 보이기(HR), 링크 파일과 도면층의 표시 필터

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };
const shown = (page: Page) => app(page, (o) => o.app.modelView.ids().length as number);
const boxes = (page: Page) => app(page, (o) => {
  const l = o.store.query().levels()[0].id;
  return [0, 2000, 4000].map((x) => o.executor.execute({ command: 'extrusion.create', args: { levelId: l, profile: [[x, 0], [x + 1000, 0], [x + 1000, 1000], [x, 1000]], height: 1000 } }).result.elementId as string);
});
const pick = (page: Page, ids: string[]) => app(page, (o, ids) => o.app.setSelection(ids), ids);
const link = async (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('rb-link').click()]);
  await chooser.setFiles(file);
  await expect(page.getByTestId('link-edges')).toBeVisible({ timeout: 60_000 });
};
const under = (page: Page) => app(page, (o) => { const it = [...o.app.under.items.values()][0]; return { visible: it.group.visible, on: Object.fromEntries(it.g.layers.map((l: any, i: number) => [l.name, it.on[i]])), lines: it.lines.geometry.getIndex().count, faint: [...it.faint].reduce((a: number, b: any) => a + b, 0) }; });

test.beforeEach(async ({ page }) => {
  page.on('filechooser', () => {});
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('고른 것을 숨기고, 그것만 남기고, 다시 보인다. 뷰마다 따로이고 새로 만든 것은 보인다', async ({ page }) => {
  const [a, b] = await boxes(page) as [string, string, string];
  await expect(page.getByTestId('view-hide')).toBeDisabled();
  await press(page, 'hh');
  await expect(page.getByTestId('toast')).toContainText('먼저 고르세요');
  await pick(page, [a]);
  await press(page, 'hh');
  expect(await shown(page)).toBe(2);
  expect(await app(page, (o) => o.app.selection.length)).toBe(0);
  await expect(page.getByTestId('view-unhide')).toContainText('1개');
  await page.screenshot({ path: 'test-results/hide.png' });
  // 다른 뷰는 그대로
  await page.getByTestId('browser-view-레벨 1').click();
  expect(await shown(page)).toBe(3);
  await expect(page.getByTestId('view-unhide')).toBeHidden();
  await page.getByTestId('browser-view-3D 뷰').click();
  expect(await shown(page)).toBe(2);
  // 분리: 숨긴 것에 더해 나머지도 숨는다. 고른 것은 골라진 채로
  await pick(page, [b]);
  await page.getByTestId('view-isolate').click();
  expect(await app(page, (o) => o.app.modelView.ids())).toEqual([b]);
  expect(await app(page, (o) => o.app.selection)).toEqual([b]);
  await page.screenshot({ path: 'test-results/isolate.png' });
  await app(page, (o) => o.executor.execute({ command: 'extrusion.create', args: { levelId: o.store.query().levels()[0].id, profile: [[0, 3000], [1000, 3000], [1000, 4000], [0, 4000]], height: 500 } }));
  expect(await shown(page)).toBe(2);
  // 표시 필터와 겹쳐도 숨긴 것은 나오지 않는다
  await page.getByTestId('part-none').click();
  expect(await shown(page)).toBe(2);
  await page.getByTestId('part-all').click();
  await press(page, 'hr');
  expect(await shown(page)).toBe(4);
  await expect(page.getByTestId('view-unhide')).toBeHidden();
});

test('링크한 도면: 파일과 도면층에 구분을 주면 표시 필터로 켜고 끈다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('browser-view-레벨 1').click();
  await link(page, { name: '배치도.dxf', mimeType: 'application/dxf', buffer: Buffer.from(planDxf()) });
  const all = await under(page);
  const names = Object.keys(all.on).filter((n) => all.on[n]);
  // 구분을 주지 않은 링크는 필터와 상관없이 보인다
  await page.getByTestId('part-structure').click();
  expect((await under(page)).lines).toBe(all.lines);
  await page.getByTestId('link-part').selectOption('site');
  expect((await under(page)).lines).toBe(0);
  await page.getByTestId('part-dim').click(); // 흐리게: 그리기만 하고 잡히지 않는다
  const dim = await under(page);
  expect([dim.lines, Object.values(dim.on).some(Boolean)]).toEqual([all.lines, false]);
  await page.getByTestId('part-dim').click();
  // 도면층 하나만 구조로
  await page.getByTestId(`link-layer-part-${names[0]}`).selectOption('structure');
  const one = await under(page);
  expect(Object.keys(one.on).filter((n) => one.on[n])).toEqual([names[0]]);
  await page.screenshot({ path: 'test-results/link-part.png' });
  await page.getByTestId('part-site').click();
  await page.getByTestId('part-structure').click(); // 사이트만
  expect((await under(page)).on[names[0]!]).toBe(0);
  await page.getByTestId(`link-layer-part-${names[0]}`).selectOption('');
  expect((await under(page)).lines).toBe(all.lines);
  // 링크도 숨기고 다시 보인다
  await press(page, 'hh');
  expect((await under(page)).visible).toBe(false);
  await press(page, 'hr');
  expect((await under(page)).visible).toBe(true);
});

test('요소를 분리하면 링크도 숨는다. SKP도 필터로 켜고 끈다', async ({ page }) => {
  test.setTimeout(120_000);
  const [a] = await boxes(page) as [string];
  const m = create();
  m.addFace([[0, 0, 0], [100, 0, 0], [100, 50, 0], [0, 50, 0]]);
  await link(page, { name: '나무.skp', mimeType: 'application/octet-stream', buffer: Buffer.from(m.toBytes()) });
  const all = await under(page);
  expect(all.visible).toBe(true);
  await page.getByTestId('link-part').selectOption('entourage');
  await page.getByTestId('part-structure').click();
  expect((await under(page)).lines).toBe(0);
  await page.getByTestId('part-entourage').click();
  expect((await under(page)).lines).toBe(all.lines);
  await page.getByTestId('part-all').click();
  await pick(page, [a]);
  await press(page, 'hi');
  expect([(await under(page)).visible, await shown(page)]).toEqual([false, 1]);
});

test('창을 익스플로드하면 창호도에서 빠질 수 있다고 알린다. 벽은 알리지 않는다', async ({ page }) => {
  const [wall, win] = await app(page, (o) => {
    const q = o.store.query();
    const w = o.executor.execute({ command: 'wall.create', args: { levelId: q.levels()[0].id, typeId: q.all('type').find((x: any) => x.name.startsWith('외벽')).id, height: 3000, lines: [{ a: [6000, 0], b: [0, 0] }] } }).result.elementIds[0];
    const typeId = q.familyTypes(q.families().find((x: any) => x.name === '고정창').id)[0].id;
    return [w, o.executor.execute({ command: 'opening.place', args: { hostId: w, typeId, at: [3000, 0] } }).result.elementId] as string[];
  }) as [string, string];
  await pick(page, [win]);
  await press(page, 'xp');
  await expect(page.getByTestId('toast')).toContainText('창과 문으로 인식되지 않을 수');
  await page.screenshot({ path: 'test-results/explode-warning.png' });
  await pick(page, [wall]);
  await press(page, 'xp');
  await expect(page.getByTestId('toast')).not.toContainText('인식되지');
});
