import { expect, test, type Page } from '@playwright/test';

// 참조 평면에 스냅: 구성요소, 문·창, 벽 그리기, 이동. 켜고 끄기 (결정사항 2026-12-27 (11))

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const at = (page: Page, x: number, y: number, z = 0) => app(page, (o, [x, y, z]) => { const v = o.viewport; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen(x, y, z); return [s.x + r.left, s.y + r.top] as [number, number]; }, [x, y, z]);
const px = (page: Page) => app(page, (o) => o.viewport.worldPerPixel() as number);
/** 새로 놓은 것 */
const seen = new Set<string>();
const last = async (page: Page) => {
  const all = await app(page, (o) => o.store.query().all('element').filter((e: any) => e.recipe.kind === 'family').map((e: any) => ({ id: e.id, at: e.recipe.at, angle: e.recipe.angle ?? 0})));
  const fresh = all.filter((e: any) => !seen.has(e.id));
  expect(fresh).toHaveLength(1);
  seen.add(fresh[0].id);
  return fresh[0];
};

test('참조 평면에 붙고, 끄면 붙지 않는다', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await app(page, (o) => {
    const q = o.store.query();
    const run = (command: string, args: object) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); };
    const ref = (a: number[], b: number[]) => run('refPlane.create', { line: [[...a, 0], [...b, 0]] });
    ref([1003, 0], [1003, 5000]);
    ref([0, 4007], [6000, 4007]);
    ref([4000, 0], [6000, 1000]);
    run('wall.create', { levelId: q.levels()[0].id, typeId: q.all('type').find((x: any) => x.name.startsWith('외벽')).id, height: 3000, lines: [{ a: [7000, -2000], b: [0, -2000] }] });
    run('floor.create', { levelId: q.levels()[0].id, typeId: q.all('type').find((x: any) => x.ifcClass === 'IfcSlabType').id, profiles: [{ profile: [[-500, -3000], [7500, -3000], [7500, 5500], [-500, 5500]] }] });
    run('refPlane.create', { line: [[2503, -2600, 0], [2503, -1000, 0]] });
  });
  await page.getByTestId('browser-view-레벨 1').click();
  for (const k of 'zf') await page.keyboard.press(k);
  await expect(page.getByTestId('status-refsnap')).toHaveClass(/on/);
  const near = 5 * (await px(page));

  // 책장(800 × 300): 구석에서 왼쪽 면과 뒷면이 두 평면에
  await page.getByTestId('rb-component').click();
  await page.mouse.move(...(await at(page, 1403 + near, 3857 - near)));
  await page.screenshot({ path: 'test-results/ref-snap.png' });
  await page.mouse.click(...(await at(page, 1403 + near, 3857 - near)));
  expect((await last(page)).at).toEqual([1403, 3857]);
  // 비스듬한 평면: 붙은 채로 Space를 누르면 나란해진다
  await page.mouse.move(...(await at(page, 5000, 500)));
  await page.keyboard.press(' ');
  await expect(page.getByTestId('prop-angle')).toHaveValue(/^26\.5/);
  await page.mouse.click(...(await at(page, 5000, 500)));
  const tilted = await last(page);
  expect(tilted.angle).toBeCloseTo(26.5651, 3);
  expect(Math.abs(tilted.at[1] - (tilted.at[0] - 4000) / 2)).toBeLessThan(0.03); // 가운데가 평면 위에
  // 끄면 간격(10)에만
  await page.getByTestId('status-refsnap').click();
  await expect(page.getByTestId('status-refsnap')).toHaveText('꺼짐');
  await page.mouse.click(...(await at(page, 1003 + near / 2, 2000)));
  const free = await last(page);
  expect(free.at[0]).not.toBe(1003);
  expect(free.at[0] % 10).toBe(0);
  await page.getByTestId('status-refsnap').click();
  await page.keyboard.press('Escape');

  // 창: 옆이 평면에
  await page.getByTestId('rb-window').click();
  await page.mouse.click(...(await at(page, 2503 + 600 + near / 2, -2000)));
  expect((await last(page)).at[0]).toBeCloseTo(3103, 1);
  await page.keyboard.press('Escape');

  // 벽: 시작은 두 평면이 만나는 점, 끝은 평면 위
  for (const k of 'wa') await page.keyboard.press(k);
  await page.mouse.click(...(await at(page, 1003 - near / 2, 4007 + near / 2)));
  await page.mouse.click(...(await at(page, 1003 - near / 2, 1000)));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // 모델의 순서는 그린 순서가 아니므로 자리로 찾는다
  // 도구를 켠 바로 그 순간부터 참조 평면이 클릭을 가로채지 않는다
  expect(await app(page, (o) => { const v = document.querySelector('[data-testid="view-notes"]')!; const off = () => v.classList.contains('off'); const before = off(); o.app.startWall(); const during = off(); o.app.finishSketch(); return [before, during, off()]; })).toEqual([false, true, false]);
  const walls = await app(page, (o) => o.store.query().all('element').filter((e: any) => e.recipe.kind === 'wall').map((e: any) => e.recipe.line));
  expect(walls).toHaveLength(2);
  const wall = walls.find((l: any) => l.a[1] !== -2000)!;
  expect([wall.a, wall.b[0]]).toEqual([[1003, 4007], 1003]);

  // 이동: 기준점을 찍고 평면까지
  await app(page, (o, id) => o.app.select(id), free.id);
  for (const k of 'mv') await page.keyboard.press(k);
  await page.mouse.click(...(await at(page, 3000, 2500)));
  await page.mouse.move(...(await at(page, 3000, 3500)));
  await page.mouse.click(...(await at(page, 3000, 4007 - near / 2)));
  const moved = await app(page, (o, id) => o.store.query().get(id, 'element').recipe.at, free.id);
  expect(moved[1] - free.at[1]).toBeCloseTo(4007 - 2500, 1);
  expect(errors).toEqual([]);
});
