import { expect, test } from '@playwright/test';

// 모양이 그대로인 요소는 메시를 다시 만들지 않는다 (결정사항 2026-12-27 (7)). 섞은 편집 뒤의 화면이 처음부터 다시 만든 화면과 같은가

test('섞은 편집 뒤의 화면 = 처음부터 다시 만든 화면. 모두 되돌리면 처음 문서', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__openbim?.app.autosave.paused === false);
  for (const seed of [1, 2]) {
    const r = await page.evaluate(async (seed) => {
      const o = (window as any).__openbim;
      const app = o.app;
      const mv = app.modelView;
      const q = () => o.store.query();
      let s = seed * 104729 + 77;
      const rnd = (n: number) => ((s = (s * 1103515245 + 12345) % 2147483648) >> 8) % n;
      const any = (l: any[]) => l[rnd(l.length)];
      const go = (command: string, args: any) => o.executor.execute({ command, args });
      for (let i = 1; q().levels().length < 3; i++) go('level.create', { elevation: i * 3300 });
      const sorted = (d: any) => JSON.stringify(Object.entries(d.entities).sort(([a], [b]) => (a < b ? -1 : 1)));
      const start = sorted(o.store.doc);
      const render = () => o.viewport.renderer.render(o.viewport.scene, o.viewport.camera);
      const els = (k?: string): any[] => q().all('element').filter((e: any) => !k || e.recipe.kind === k);
      const type = (c: string) => any(q().all('type').filter((x: any) => x.ifcClass === c)).id;
      const pt = () => [rnd(13) * 1000, rnd(9) * 1000] as [number, number];
      const moved = (d: number[]) => { const e = any(els()); if (e) go('elements.move', { ids: [e.id], delta: d }); return e; };
      const make: (() => void)[] = [
        () => { const a = pt(); const d = 3000 + rnd(4) * 1000; const l = rnd(2); const L = q().levels(); go('wall.create', { levelId: L[l].id, topLevelId: L[l + 1].id, typeId: type('IfcWallType'), lines: [{ a, b: rnd(2) ? [a[0], a[1] + d] : [a[0] + d, a[1]] }] }); },
        () => { const [x, y] = pt(); go('floor.create', { levelId: any(q().levels()).id, typeId: type('IfcSlabType'), profiles: [{ profile: [[x, y], [x + 5000, y], [x + 5000, y + 4000], [x, y + 4000]] }] }); },
        () => { const w = any(els('wall')); if (!w) return; const { a, b } = w.recipe.line; const t = 0.3 + rnd(5) / 10; go('opening.place', { hostId: w.id, typeId: any(q().all('type').filter((x: any) => x.family)).id, at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], faceFlipped: !!rnd(2) }); },
      ];
      const edit: (() => void)[] = [
        ...make,
        () => void moved([(rnd(5) - 2) * 100, (rnd(5) - 2) * 100]),
        () => { const e = moved([500, 0]); render(); if (e) go('elements.move', { ids: [e.id], delta: [-500, 0] }); }, // 갔다가 제자리로
        () => { const e = any(els()); if (e && rnd(2)) go('elements.delete', { ids: [e.id] }); },
        () => { const e = any(els()); if (e && !rnd(3)) go('elements.explode', { ids: [e.id] }); },
        () => { const e = any(els('floor')); if (!e) return; const p = e.recipe.profile.outer; go('floor.setSlope', { elementId: e.id, slope: rnd(3) ? { a: p[0].slice(0, 2), b: p[2].slice(0, 2), za: 0, zb: -60 } : null }); },
        () => { for (let i = 0; i <= rnd(3); i++) if (els().length > 3) app.undo(); },
        () => app.redo(),
        () => app.openView(any(q().views()).id),
        () => void go('view.edit', { viewId: app.activeView().id, showParts: any([null, ['structure'], ['fenestration', 'exterior']]), dimOthers: !!rnd(2) }),
        () => { const e = any(els()); if (e) app.setSelection([e.id]), app.hideSelected(!rnd(4)); },
        () => app.endTemp(),
      ];
      const hash = (a: ArrayLike<number> | undefined) => { let x = 17; for (let i = 0; i < (a?.length ?? 0); i++) x = (Math.imul(x, 31) + Math.round(a![i]! * 50)) | 0; return `${a?.length ?? 0}:${x}`; };
      const snap = () => new Map<string, string>([...mv.meshes].map(([id, m]: any) => [id, JSON.stringify([m.visible, m.position.z, hash(m.geometry.getAttribute('position')?.array), hash(m.children[0].geometry.getAttribute('position')?.array), ...(m.visible ? [hash(m.userData.shownEdges?.array), hash(m.userData.hiddenSeams?.segs)] : [])])]));
      const wrong: string[] = [];
      for (let n = 0; n < 90; n++) {
        any(n < 25 ? make : edit)();
        if (!rnd(3)) render();
        if (n % 30 !== 29) continue;
        await app.whenDrawn(60_000);
        render();
        const now = snap();
        mv.made.clear();
        for (const id of [...mv.meshes.keys()]) mv.rebuild(id);
        await app.whenDrawn(60_000);
        render();
        const fresh = snap();
        for (const id of new Set([...now.keys(), ...fresh.keys()])) if (now.get(id) !== fresh.get(id)) wrong.push(`${n} ${q().get(id, 'element')?.recipe.kind} ${now.get(id)} ${fresh.get(id)}`);
      }
      const count = els().length;
      while (els().length && o.store.canUndo) app.undo();
      return { count, wrong, back: sorted(o.store.doc) === start };
    }, seed);
    expect(r.count).toBeGreaterThan(10);
    expect(r.wrong).toEqual([]);
    expect(r.back).toBe(true);
  }
  expect(errors).toEqual([]);
});
