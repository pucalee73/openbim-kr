import { expect, test, type Page } from '@playwright/test';

// 벽 끝의 접합을 끄면 그 끝을 감고, [윗면 마감]을 켜면 윗면도 덮는다
const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;

test('속성창에서 끝과 윗면을 마감하고 되돌린다', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  const ids = await app(page, (o) => {
    const q = o.store.query();
    const type = (n: string) => q.all('type').find((t: any) => t.ifcClass === 'IfcWallType' && t.name.startsWith(n)).id;
    const wall = (n: string, y: number) => o.executor.execute({ command: 'wall.create', args: { levelId: q.levels()[0].id, typeId: type(n), lines: [{ a: [0, y], b: [2000, y] }], height: 1500 } }).result.elementIds[0] as string;
    return [wall('내벽', 0), wall('외벽', 1500), wall('칸막이', 3000)];
  });
  const params = (id: string) => app(page, (o, id) => o.store.query().get(id, 'element').params, id);
  for (const id of ids) {
    await app(page, (o, id) => o.app.setSelection([id]), id);
    await page.getByTestId('opt-join-end').click();
    await page.getByTestId('opt-cap-top').click();
    expect(await params(id)).toMatchObject({ noJoinEnd: true, capTop: true });
  }
  await app(page, (o) => { o.app.setSelection([]); return o.app.whenDrawn(60000); });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/wall-cap-3d.png' });
  await page.getByTestId('browser-view-레벨 1').click();
  await app(page, (o) => { const v = o.viewport; v.view.target.set(1500, 1300, 0); v.view.halfHeight = 700; v.updateCamera(); return o.app.whenDrawn(60000); });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/wall-cap-plan.png' });
  await app(page, async (o) => { const r = o.executor.execute({ command: 'view.create', args: { viewType: 'section', line: [[1000, -1000], [1000, 4500]], depth: 1500, name: '단면' } }); o.app.openView(r.result.viewId); await o.app.whenDrawn(60000); const v = o.viewport; v.view.target.set(1000, 1500, 700); v.view.halfHeight = 1500; v.updateCamera(); });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/wall-cap-section.png' });
  await app(page, (o, id) => o.app.setSelection([id]), ids[0]);
  await page.getByTestId('opt-cap-top').click();
  expect((await params(ids[0]!)).capTop).toBeUndefined();
  expect(errors).toEqual([]);
});
