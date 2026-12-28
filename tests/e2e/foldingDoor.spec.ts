import { expect, test } from '@playwright/test';

// 접이문: 벽에 놓고 접은 각도를 고친다 (결정사항 2026-12-28 (9))
test('접이문을 놓고 속성창에서 접는다', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  const id = await page.evaluate(() => {
    const o = (window as any).__openbim;
    const q = o.store.query();
    const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const levelId = q.levels()[0].id;
    const [wall] = run('wall.create', { levelId, typeId: q.all('type').find((x: any) => x.ifcClass === 'IfcWallType').id, height: 3000, lines: [{ a: [16000, 0], b: [0, 0] }] }).elementIds;
    const types = q.familyTypes(q.families().find((f: any) => f.name === '접이문').id);
    const put = (i: number, x: number, values: object) => run('opening.place', { hostId: wall, typeId: types[i].id, at: [x, 0], values }).elementId;
    put(0, 13500, { open: 60 });
    put(2, 7500, { open: 75 });
    return put(1, 2200, {});
  });
  await page.evaluate(() => (window as any).__openbim.app.whenDrawn(60_000));
  await page.evaluate((x) => (window as any).__openbim.app.select(x), id);
  const f = page.getByTestId('prop-fv-open');
  await f.fill('45');
  await f.press('Enter');
  expect(await page.evaluate((x) => (window as any).__openbim.store.query().get(x, 'element').recipe.values.open, id)).toBe(45);
  await page.evaluate(() => (window as any).__openbim.app.select(null));
  for (const k of 'zf') await page.keyboard.press(k);
  await page.evaluate(() => (window as any).__openbim.app.whenDrawn(60_000));
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/folding-3d.png' });
  await page.getByTestId('browser-view-레벨 1').click();
  for (const k of 'zf') await page.keyboard.press(k);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/folding-plan.png' });
  expect(errors).toEqual([]);
});
