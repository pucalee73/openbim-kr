import { expect, test, type Page } from '@playwright/test';

// 3D 단면 상자의 잘린 선, 가는 선, 상자 강조의 굵기 (콜리, 결정사항 2026-12-28 (6))
const house = (page: Page) => page.evaluate(async () => {
  const o = (window as any).__openbim;
  const q = () => o.store.query();
  const go = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
  const type = (n: string) => q().all('type').find((x: any) => x.name.startsWith(n)).id;
  const l1 = q().levels()[0].id;
  const l2 = go('level.create', { elevation: 3300, name: '레벨 2' }).levelId;
  const walls = go('wall.create', { levelId: l1, topLevelId: l2, typeId: type('외벽'), lines: [{ a: [0, 0], b: [0, 4000] }, { a: [0, 4000], b: [6000, 4000] }, { a: [6000, 4000], b: [6000, 0] }, { a: [6000, 0], b: [0, 0] }] }).elementIds;
  for (const [levelId, name] of [[l1, '콘크리트'], [l2, '주택']]) go('floor.create', { levelId, typeId: type(name!), profiles: [{ profile: [[-100, -100], [6100, -100], [6100, 4100], [-100, 4100]] }] });
  const win = q().familyTypes(q().families().find((f: any) => f.name === '고정창').id)[0].id;
  go('opening.place', { hostId: walls[3], typeId: win, at: [1500, 0] });
  await o.app.whenDrawn(60_000);
  const v = o.app.activeView();
  go('view.edit', { viewId: v.id, sectionBox: { min: [-1000, 1500, -500], max: [4000, 5000, 2000] } });
});
/** 평면마다 선의 굵기와 선분 수 */
const lines = (page: Page) => page.evaluate(() => (window as any).__openbim.app.sectionBox.outline.children.map((c: any) => ({ plane: c.userData.plane, w: c.material.linewidth, n: c.geometry.attributes.instanceStart.count, depth: c.material.depthTest })) as { plane: number; w: number; n: number; depth: boolean }[]);
const planes = (l: { plane: number }[]) => [...new Set(l.map((x) => x.plane))].sort();
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: `test-results/${name}.png` });
};

test('잘린 면마다 재료의 굵기로 선을 그리고, 면을 옮기면 따라가고, 가는 선으로 보면 모두 같다', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await house(page);
  await page.evaluate(() => { const o = (window as any).__openbim; const v = o.viewport; v.view.target.set(2500, 2500, 1200); v.view.halfHeight = 2600; v.updateCamera(); });
  const l = await lines(page);
  expect(planes(l)).toEqual([1, 2, 5]); // 집을 지나는 면 셋: x 최대, y 최소, z 최대
  expect([...new Set(l.map((x) => x.w))].sort()).toEqual([1, 1.5, 2.5]);
  expect(l.every((x) => x.depth)).toBe(true);
  await shot(page, 'section-lines');
  // 면을 옮기면 그 면의 선만 새 자리로
  const at = (i: number) => page.evaluate((i) => { const c = (window as any).__openbim.app.sectionBox.outline.children.find((c: any) => c.userData.plane === i); const a = c.geometry.attributes.instanceStart.data.array; return Math.round(Math.max(...Array.from(a as number[]).filter((_, k) => k % 3 === 2))); }, i);
  expect(await at(5)).toBe(2000);
  await page.evaluate(() => { const s = (window as any).__openbim.app.sectionBox; const b = s.box.clone(); b.max.z = 1000; s.setBox(b); });
  await expect.poll(async () => planes(await lines(page))).toEqual([1, 2, 5]);
  expect(await at(5)).toBe(1000);
  // 가는 선: 단추와 단축키. 새로 열어도 기억한다
  await page.getByTestId('view-thin').click();
  await expect(page.getByTestId('view-thin')).toHaveClass(/ on$/);
  expect(new Set((await lines(page)).map((x) => x.w))).toEqual(new Set([1]));
  await page.evaluate(() => { const o = (window as any).__openbim; o.app.refresh(); });
  await shot(page, 'section-lines-thin');
  await page.keyboard.press('t');
  await page.keyboard.press('l');
  await expect(page.getByTestId('view-thin')).not.toHaveClass(/ on$/);
  expect(Math.max(...(await lines(page)).map((x) => x.w))).toBe(2.5);
  // 평면도에서도 같은 단추
  await page.getByTestId('view-thin').click();
  await page.getByTestId('browser-view-레벨 1').click();
  await page.waitForTimeout(200);
  expect(new Set((await lines(page)).map((x) => x.w))).toEqual(new Set([1]));
  expect((await lines(page)).every((x) => !x.depth)).toBe(true);
  await page.getByTestId('browser-view-3D 뷰').click();
  expect(planes(await lines(page)).length).toBe(3);
  // 고른 상자의 파란 테두리
  await page.evaluate(() => (window as any).__openbim.app.sectionBox.select(true));
  expect(await page.evaluate(() => (window as any).__openbim.app.sectionBox.hl.children.map((c: any) => c.material.linewidth))).toEqual([5, 1.5]);
  await page.getByTestId('view-thin').click();
  await shot(page, 'section-lines-picked');
  // 상자를 끄면 선도 없다
  await page.getByTestId('view-thin').click();
  await page.getByTestId('rb-sectionBox').click();
  expect(await lines(page)).toEqual([]);
  await page.reload();
  await expect(page.getByTestId('view-thin')).toHaveClass(/ on$/);
  expect(errors).toEqual([]);
});
