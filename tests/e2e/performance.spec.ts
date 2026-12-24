import { expect, test } from '@playwright/test';

// 큰 모델의 속도 (결정사항 2026-12-23 (10)). 상한은 넉넉하다: 개수의 제곱으로 느려지는 실수를 잡는 용도
const COUNT = 3000;
const LIMIT = { load: 5000, edit: 1000, planEdit: 1000, modelEdges: 1000 }; // ms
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
  for (const key of ['load', 'edit', 'planEdit', 'modelEdges'] as const) expect(r[key], key).toBeLessThan(LIMIT[key]);
  for (const key of ['3d', 'plan'] as const) expect(r.calls[key]!, `${key} 그리기 명령`).toBeLessThan(CALLS[key]);
});
