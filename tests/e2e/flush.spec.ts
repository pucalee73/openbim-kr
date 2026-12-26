import { expect, test, type Page } from '@playwright/test';

// 이어진 면의 선 지우기: 같은 평면·같은 재료면 요소 사이의 선이 없다. 고르기·숨기기·옮기기를 하면 돌아온다

const settle = (page: Page) => page.evaluate(() => { const v = (window as any).__openbim.viewport; v.renderer.render(v.scene, v.camera); });
/** 요소마다 실제로 그리는 모서리 길이(mm) */
const drawn = async (page: Page) => {
  await settle(page);
  return page.evaluate(() => {
    const { app } = (window as any).__openbim;
    return [...app.modelView.meshes.values()].map((m: any) => {
      const s = (m.userData.shownEdges ?? m.children[0].geometry.getAttribute('position')).array;
      let n = 0;
      for (let i = 0; i < s.length; i += 6) n += Math.hypot(s[i + 3] - s[i], s[i + 4] - s[i + 1], s[i + 5] - s[i + 2]);
      return Math.round(n);
    });
  });
};
const run = (page: Page, command: string, args: object) => page.evaluate(([command, args]) => { const r = (window as any).__openbim.app.run({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; }, [command, args] as const);
/** 1000 × 200 × 3000 상자 둘: 옆으로 나란히 */
const two = (page: Page) =>
  page.evaluate(() => {
    const { app, store } = (window as any).__openbim;
    const levelId = store.query().levels()[0].id;
    const materialId = store.query().all('material')[0].id;
    const ids = [0, 1000].map((x) => app.run({ command: 'extrusion.create', args: { levelId, profile: [[x, 0], [x + 1000, 0], [x + 1000, 200], [x, 200]], height: 3000 } }).result.elementId);
    app.run({ command: 'elements.setMaterial', args: { ids, materialId } });
    app.setSelection([]);
    return ids as string[];
  });
const ALL = 4 * (1000 + 200 + 3000);
const JOINED = ALL - 2 * (200 + 3000);

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as any).__errors = errors;
  await page.goto('/');
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('맞닿음·겹침·어긋남·다른 재료·실행 취소', async ({ page }) => {
  const [, b] = await two(page);
  expect(await drawn(page)).toEqual([JOINED, JOINED]);
  await run(page, 'elements.move', { ids: [b], delta: [-300, 0] }); // 300 겹침
  expect(await drawn(page)).toEqual([JOINED, JOINED]);
  await run(page, 'elements.move', { ids: [b], delta: [300, 1] }); // 1 mm 어긋남: 윗면·밑면만 이어진다
  for (const n of await drawn(page)) expect(n).toBeGreaterThan(ALL - 2 * 200 - 1);
  await run(page, 'elements.move', { ids: [b], delta: [500, -1] }); // 떨어짐
  expect(await drawn(page)).toEqual([ALL, ALL]);
  await page.evaluate(() => { const { app } = (window as any).__openbim; for (let i = 0; i < 3; i++) app.undo(); });
  expect(await drawn(page)).toEqual([JOINED, JOINED]);
  const other = await page.evaluate(() => (window as any).__openbim.store.query().all('material')[1].id);
  await run(page, 'elements.setMaterial', { ids: [b], materialId: other });
  expect(await drawn(page)).toEqual([ALL, ALL]);
});

test('하나를 숨기거나 지우면 남은 것의 선이 돌아온다', async ({ page }) => {
  const [, b] = await two(page);
  expect(await drawn(page)).toEqual([JOINED, JOINED]);
  await page.evaluate((b) => (window as any).__openbim.app.modelView.setVisible(b, false), b);
  expect((await drawn(page))[0]).toBe(ALL);
  await page.evaluate((b) => (window as any).__openbim.app.modelView.setVisible(b, true), b);
  expect(await drawn(page)).toEqual([JOINED, JOINED]);
  await run(page, 'elements.delete', { ids: [b] });
  expect(await drawn(page)).toEqual([ALL]);
});

test('고르면 고른 요소의 윤곽이 모두 보인다', async ({ page }) => {
  const [a] = await two(page);
  // 파란 모서리 정점의 수 (정점 색)
  const blue = () => page.evaluate(() => {
    let n = 0;
    (window as any).__openbim.viewport.scene.traverse((o: any) => {
      const c = o.isLineSegments && o.geometry.getAttribute('color');
      if (c) for (let i = 0; i < c.count; i++) if (c.getZ(i) > 0.3 && c.getX(i) < 0.1) n++;
    });
    return n;
  });
  await settle(page);
  const none = await blue();
  await page.evaluate((a) => (window as any).__openbim.app.setSelection([a]), a);
  await settle(page);
  expect((await blue()) - none).toBe(24);
});

test('나란히 붙은 상자 2,000개: 처음과 하나 옮길 때의 시간', async ({ page }) => {
  test.setTimeout(120_000);
  await two(page);
  const r = await page.evaluate(() => {
    const o = (window as any).__openbim;
    const src = o.store.doc.entities;
    const first = o.store.query().all('element')[0].id;
    const rels = Object.values(src).filter((e: any) => e.kind === 'relation' && e.related === first) as any[];
    const entities: any = { ...src };
    let k = 0;
    const gid = () => `0flus${String(k++).padStart(17, '0')}`;
    for (let i = 2; i < 2000; i++) {
      const [x, y] = [(i % 50) * 1000, Math.floor(i / 50) * 200];
      const id = gid();
      entities[id] = { ...src[first], id, recipe: { kind: 'extrusion', profile: { outer: [[x, y], [x + 1000, y], [x + 1000, y + 200], [x, y + 200]] } } };
      for (const q of rels) { const rid = gid(); entities[rid] = { ...q, id: rid, related: id }; }
    }
    o.app.loadDoc({ ...o.store.doc, entities }, null);
    const time = (f: () => void) => { const s = performance.now(); f(); return Math.round(performance.now() - s); };
    const again = (boxes: any[]) => time(() => { o.app.modelView.changed.push(...boxes); o.app.modelView.settleEdges(); });
    const flat = o.app.modelView.flat;
    return { all: again([...flat.values()].map((f: any) => f.box)), one: again([flat.get(first).box]), move: time(() => { o.app.run({ command: 'elements.move', args: { ids: [first], delta: [0, -10] } }); o.app.modelView.settleEdges(); }) };
  });
  console.log('이어진 면', JSON.stringify(r));
  expect(r.all).toBeLessThan(6000);
  expect(r.one).toBeLessThan(200);
  expect(r.move).toBeLessThan(1500);
});
