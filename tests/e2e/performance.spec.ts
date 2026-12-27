import { expect, test, type Page } from '@playwright/test';

// 큰 모델의 속도 (결정사항 2026-12-23 (10)). 상한은 넉넉하다: 개수의 제곱으로 느려지는 실수를 잡는 용도
const COUNT = 3000;
const LIMIT = { load: 5000, edit: 1000, planEdit: 1000, modelEdges: 1000 }; // ms
/** 느린 기계에서 도는 만큼 상한을 늘린다: 정해진 계산에 걸린 시간 ÷ 보통 기계의 시간 (CI 기계가 5배 느린 날이 있었다) */
const NORMAL = 15; // ms
const slowness = async (page: Page) => {
  const ms = await page.evaluate(() => {
    const once = () => {
      const s = performance.now();
      const m = new Map<string, number[]>();
      for (let i = 0; i < 100_000; i++) m.set(`k${i % 5000}`, [i, Math.sqrt(i), Math.sin(i)]);
      [...m.values()].sort((a, b) => a[2]! - b[2]!);
      return performance.now() - s;
    };
    return [once(), once(), once(), once(), once()].sort((a, b) => a - b)[2]!;
  });
  console.log('기준 계산', Math.round(ms));
  return Math.max(1, ms / NORMAL);
};
const CALLS = { '3d': 60, plan: 100 }; // 한 화면의 그리기 명령 수 (묶어 그리기: 결정사항 2026-12-24 (6))

test(`상자 ${COUNT}개: 띄우기·편집·모서리 모으기 시간과 그리기 명령 수`, async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__openbim?.app.autosave.paused === false);
  const r = await page.evaluate(async (count) => {
    const o = (window as any).__openbim;
    const app = o.app;
    const time = (f: () => void) => {
      const s = performance.now();
      f();
      return Math.round(performance.now() - s);
    };
    // 상자 하나를 만들어 문서 안에서 복제한다 (명령 3,000번을 돌리지 않게)
    const levelId = o.store.query().levels()[0].id;
    const first = app.run({ command: 'extrusion.create', args: { levelId, profile: [[0, 0], [1000, 0], [1000, 500], [0, 500]], height: 3000 } }).result.elementId;
    const src = o.store.doc.entities;
    const rels = Object.values(src).filter((e: any) => e.kind === 'relation' && e.related === first) as any[];
    const entities: any = { ...src };
    let k = 0;
    const gid = () => `0perf${String(k++).padStart(17, '0')}`;
    for (let i = 1; i < count; i++) {
      const [x, y] = [(i % 60) * 1500, Math.floor(i / 60) * 1500];
      const id = gid();
      entities[id] = { ...src[first], id, recipe: { kind: 'extrusion', profile: { outer: [[x, y], [x + 1000, y], [x + 1000, y + 500], [x, y + 500]] } } };
      for (const q of rels) {
        const rid = gid();
        entities[rid] = { ...q, id: rid, related: id };
      }
    }
    const doc = { ...o.store.doc, entities };
    const load = time(() => app.loadDoc(doc, null));
    const edit = time(() => app.run({ command: 'elements.move', args: { ids: [first], delta: [10, 0] } }));
    const modelEdges = time(() => app.modelEdges());
    const gl = o.viewport.renderer;
    const calls: Record<string, number> = {};
    for (const type of ['3d', 'plan']) {
      app.openView(o.store.query().views().find((v: any) => v.viewType === type).id);
      o.viewport.fit();
      gl.render(o.viewport.scene, o.viewport.camera);
      calls[type] = gl.info.render.calls;
    }
    const planEdit = time(() => app.run({ command: 'elements.move', args: { ids: [first], delta: [10, 0] } })); // 평면도: 절단선·잘린 면 채움까지
    return { elements: o.store.query().all('element').length, load, edit, planEdit, modelEdges, calls };
  }, COUNT);
  console.log('속도', JSON.stringify(r));
  expect(r.elements).toBe(COUNT);
  const slow = await slowness(page);
  for (const key of ['load', 'edit', 'planEdit', 'modelEdges'] as const) expect(r[key], key).toBeLessThan(LIMIT[key] * slow);
  for (const key of ['3d', 'plan'] as const) expect(r.calls[key]!, `${key} 그리기 명령`).toBeLessThan(CALLS[key]);
});

test('창과 문이 많은 층: 벽을 옮기고 필터를 바꾸는 시간', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__openbim?.app.autosave.paused === false);
  const r = await page.evaluate(async () => {
    const o = (window as any).__openbim;
    const q = () => o.store.query();
    const go = (command: string, args: any) => { const r = o.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; };
    const type = (n: string) => q().all('type').find((x: any) => x.name.startsWith(n)).id;
    const family = (n: string) => q().familyTypes(q().families().find((x: any) => x.name === n).id)[0].id;
    const [W, D] = [40000, 15000];
    const levelId = q().levels()[0].id;
    const topLevelId = go('level.create', { elevation: 3300 }).levelId;
    const wall = (t: string, lines: object[]) => go('wall.create', { levelId, topLevelId, typeId: type(t), lines }).elementIds as string[];
    const ext = wall('외벽', [{ a: [0, 0], b: [0, D] }, { a: [0, D], b: [W, D] }, { a: [W, D], b: [W, 0] }, { a: [W, 0], b: [0, 0] }]);
    const rooms = Array.from({ length: 9 }, (_, i) => (i + 1) * 4000).flatMap((x) => [{ a: [x, 0], b: [x, 6000] }, { a: [x, 9000], b: [x, D] }]);
    const inner = wall('내벽', [...rooms, { a: [0, 6000], b: [W, 6000] }, { a: [0, 9000], b: [W, 9000] }]);
    go('floor.create', { levelId, typeId: type('주택'), profiles: [{ profile: [[0, 0], [W, 0], [W, D], [0, D]] }] });
    for (let x = 2000; x < W; x += 4000) for (const [hostId, name, y] of [[ext[1], '고정창', D], [ext[3], '두 칸 창', 0], [inner[18], '외여닫이문', 6000], [inner[19], '외여닫이문', 9000]] as const) go('opening.place', { hostId, typeId: family(name), at: [x, y] });
    await o.app.whenDrawn(120_000);
    const draw = () => o.viewport.renderer.render(o.viewport.scene, o.viewport.camera);
    const time = (f: () => void) => { draw(); const s = performance.now(); f(); draw(); return Math.round(performance.now() - s); };
    const viewId = o.app.activeView().id;
    return {
      elements: q().all('element').length,
      move: time(() => go('elements.move', { ids: [inner[2]], delta: [10, 0] })),
      filter: time(() => go('view.edit', { viewId, showParts: ['structure'] })),
    };
  });
  console.log('속도', JSON.stringify(r));
  // 선 숨기기가 모든 면을 훑던 때는 벽 하나를 옮기는 데 3,500 ms였다
  const slow = await slowness(page);
  expect(r.move).toBeLessThan(2000 * slow);
  expect(r.filter).toBeLessThan(2500 * slow);
});
