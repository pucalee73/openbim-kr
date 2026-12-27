import { expect, test } from '@playwright/test';

// 창의 바깥 측면: 판, 창대, 치장벽돌이 감아 들어오기 (결정사항 2026-12-28 (2))
test('벽돌벽의 창: 판으로 두른 것과 벽돌이 감아 들어온 것', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  const { win, plate } = await page.evaluate(() => {
    const { store, executor } = (window as any).__openbim;
    const run = (command: string, args: object) => { const r = executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const q = store.query();
    const levelId = q.levels()[0].id;
    const wall = run('wall.create', { levelId, typeId: q.all('type').find((x: any) => x.name.startsWith('외벽')).id, height: 3000, lines: [{ a: [0, 0], b: [6000, 0] }] }).elementIds[0];
    const fam = q.families('window').find((f: any) => f.name === '고정창').id;
    const [a, b] = q.familyTypes(fam);
    run('familyType.edit', { typeId: b.id, values: { W: 1200, H: 1500, wrapOut: true } });
    const place = (typeId: string, x: number) => run('opening.place', { hostId: wall, typeId, at: [x, 0], sill: 900 }).elementId;
    const f = store.query();
    void f;
    return { plate: place(a.id, 1500), win: place(b.id, 4000) };
  });
  // 바깥에서 비스듬히
  await page.evaluate(() => (window as any).__openbim.executor.execute({ command: 'view.create', args: { viewType: '3d', name: '바깥', camera: { eye: [5200, 3200, 2500], target: [3200, 200, 1650], lens: 35 } } }));
  await page.getByTestId('browser-view-바깥').click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/reveal-3d.png' });
  await page.getByTestId('browser-view-레벨 1').click();
  await page.evaluate((id) => (window as any).__openbim.app.select(id), win);
  await page.waitForTimeout(300);
  const c = await page.evaluate(() => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const q = v.toScreen(3400, 100, 0); return [q.x + r.left, q.y + r.top] as const; });
  await page.evaluate(() => (window as any).__openbim.app.select(null));
  await page.mouse.move(...c);
  for (let i = 0; i < 9; i++) await page.mouse.wheel(0, -240);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/reveal-plan.png' });
  const forms = await page.evaluate(([a, b]) => {
    const o = (window as any).__openbim; const q = o.store.query();
    const names = (id: string) => { const t = q.typeOf(id); const f = q.get(t.family, 'family'); return o.app.modelView.meshes.get(id) ? [f.name, t.values?.wrapOut ?? false] : null; };
    return [names(a!), names(b!)];
  }, [plate, win]);
  expect(forms).toEqual([['고정창', false], ['고정창', true]]);
  expect(errors).toEqual([]);
});
