import { expect, test, type Page } from '@playwright/test';

// 노출 측면 컨트롤 (콜리, 결정사항 2026-12-28 (3)): 맨 위 재료만 남기고 나머지를 들인 뒤, 그 밑에 벽을 넣는다 (변경 2026-12-29 (15))
const at = (page: Page, x: number, y: number, z = 0) => page.evaluate(([x, y, z]) => { const v = (window as any).__openbim.viewport; const r = v.canvas.getBoundingClientRect(); const q = v.toScreen(x, y, z); return [q.x + r.left, q.y + r.top] as [number, number]; }, [x, y, z] as const);
const run = (page: Page, command: string, args: object) => page.evaluate(([command, args]) => { const r = (window as any).__openbim.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; }, [command, args] as const) as Promise<any>;
const pick = (page: Page, ids: string[]) => page.evaluate((ids) => { const { app } = (window as any).__openbim; app.selection = ids; app.modelView.setSelected(ids); app.refresh(); }, ids);
const recipe = (page: Page, id: string) => page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'element').recipe, id);
const right = (p: any) => Math.round(Math.max(...p.outer.map((q: number[]) => q[0])));
const pull = async (page: Page, z: number, from: number, to: number) => {
  const a = await at(page, from, 2000, z);
  const b = await at(page, to, 2000, z);
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move((a[0] + b[0]) / 2, a[1]);
  await page.mouse.move(...b, { steps: 3 });
  await page.mouse.up();
};

test('바닥과 천장의 노출 측면: 켜고, 나머지 재료를 들이고, 밑에 벽을 넣는다', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await run(page, 'level.create', { elevation: 3300, name: '레벨 2' });
  const [l1, l2, slab, ceil, part] = await page.evaluate(() => {
    const q = (window as any).__openbim.store.query();
    const type = (c: string, n = '') => q.all('type').find((x: any) => x.ifcClass === c && x.name.startsWith(n)).id;
    return [...q.levels().map((l: any) => l.id), type('IfcSlabType'), type('IfcCoveringType'), type('IfcWallType', '칸막이')];
  });
  const box = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]];
  const floor = (await run(page, 'floor.create', { levelId: l2, typeId: slab, profiles: [{ profile: box }] })).elementIds[0];
  const ceiling = (await run(page, 'ceiling.create', { levelId: l1, typeId: ceil, profiles: [{ profile: box }], height: 2400 })).elementIds[0];
  await page.getByTestId('browser-view-레벨 2').click();
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.target.set(6000, 2000, 3300); v.view.halfHeight = 700; v.updateCamera(); });
  await pick(page, [floor]);
  await expect(page.getByTestId('face-edit')).toHaveCount(0);
  await page.getByTestId('prop-face').click();
  await expect(page.getByTestId('prop-face-material')).toContainText('지정마루');
  await page.getByTestId('face-edit').click();
  await pull(page, 3300, 6000, 5880);
  await page.screenshot({ path: 'test-results/face-sketch.png' });
  await page.getByTestId('rb-finish').click();
  const r = await recipe(page, floor);
  expect(right(r.face)).toBe(6000);
  expect(Math.abs(right(r.profile) - 5880)).toBeLessThan(15);
  // 보통의 경계 편집은 맨 위 재료의 경계. 나머지는 그대로
  await page.evaluate((id) => (window as any).__openbim.app.enterSketch(id), floor);
  await pull(page, 3300, 6000, 6120);
  await page.getByTestId('rb-finish').click();
  const wide = await recipe(page, floor);
  expect(right(wide.face)).toBeGreaterThan(6100);
  expect(right(wide.profile)).toBe(right(r.profile));
  await run(page, 'floor.edit', { elementId: floor, profile: box });
  // 밑에 벽을 넣는다
  await run(page, 'plate.setFace', { elementId: floor, profile: [[0, 0], [6120, 0], [6120, 4000], [0, 4000]] });
  const w = (await run(page, 'wall.create', { levelId: l1, typeId: part, topLevelId: l2, lines: [{ a: [6050, 0], b: [6050, 4000] }] })).elementIds[0];
  expect(w).toBeTruthy();
  // 천장은 맨 아래 재료
  await pick(page, [ceiling]);
  await page.getByTestId('prop-face').click();
  await expect(page.getByTestId('prop-face-material')).toContainText('석고보드');
  await run(page, 'view.create', { viewType: '3d', name: '모서리', camera: { eye: [7300, -900, 3700], target: [6000, 300, 3150], lens: 35 } });
  await page.getByTestId('browser-view-모서리').click();
  await pick(page, []);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/face-3d.png' });
  await run(page, 'view.create', { viewType: 'section', name: '단면 A', line: [[5000, 2000], [7000, 2000]], depth: 1000 });
  await page.getByTestId('browser-view-단면 A').click();
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.target.set(6000, 2000, 3150); v.view.halfHeight = 300; v.updateCamera(); });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/face-section.png' });
  // 끄면 돌아온다
  await pick(page, [floor]);
  await page.getByTestId('prop-face').click();
  expect((await recipe(page, floor)).face).toBeUndefined();
  expect(right((await recipe(page, floor)).profile)).toBe(6120);
  expect(errors).toEqual([]);
});
