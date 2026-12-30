import { expect, test, type Page } from '@playwright/test';

// 언어 전환 (콜리, 결정사항 2026-12-28 (5))
const run = (page: Page, command: string, args: object) => page.evaluate(([command, args]) => { const r = (window as any).__openbim.executor.execute({ command, args }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.result; }, [command, args] as const) as Promise<any>;
/** 화면에 남은 한글 (언어 단추는 빼고) */
const korean = (page: Page) => page.evaluate(() => {
  const out = new Set<string>();
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.lang') || el.closest('script, style')) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '');
    const value = el instanceof HTMLInputElement ? el.value : '';
    for (const s of [...own, el.getAttribute('title') ?? '', el.getAttribute('placeholder') ?? '', el.getAttribute('label') ?? '', value]) if (/[가-힣]/.test(s)) out.add(s.trim());
  }
  return [...out];
});
const pick = (page: Page, ids: string[]) => page.evaluate((ids) => { const { app } = (window as any).__openbim; app.selection = ids; app.modelView.setSelected(ids); app.refresh(); }, ids);
const doc = (page: Page) => page.evaluate(() => JSON.stringify((window as any).__openbim.store.doc));

test('영어로 바꾸면 화면 어디에도 한글이 남지 않고, 모델과 실행 취소는 그대로다', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('app-title')).toHaveText('BIMBLY');
  await run(page, 'level.create', { elevation: 3300, name: '레벨 2' });
  const [l1, l2, ext, slab, ceil, win, rail] = await page.evaluate(() => {
    const q = (window as any).__openbim.store.query();
    const type = (c: string, n = '') => q.all('type').find((x: any) => x.ifcClass === c && x.name.startsWith(n)).id;
    const fam = (n: string) => q.familyTypes(q.families().find((x: any) => x.name === n).id)[0].id;
    return [...q.levels().map((l: any) => l.id), type('IfcWallType'), type('IfcSlabType'), type('IfcCoveringType'), fam('두 칸 창'), fam('난간')];
  });
  const box = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]];
  const wall = (await run(page, 'wall.create', { levelId: l1, typeId: ext, topLevelId: l2, lines: [{ a: [0, 0], b: [6000, 0] }] })).elementIds[0];
  const floor = (await run(page, 'floor.create', { levelId: l1, typeId: slab, profiles: [{ profile: box }] })).elementIds[0];
  const ceiling = (await run(page, 'ceiling.create', { levelId: l1, typeId: ceil, profiles: [{ profile: box }], height: 2400 })).elementIds[0];
  const window_ = (await run(page, 'opening.place', { hostId: wall, typeId: win, at: [3000, 0] })).elementId;
  const comp = (await run(page, 'component.place', { typeId: rail, levelId: l1, at: [3000, 3000] })).elementId;
  await run(page, 'view.create', { viewType: 'section', name: '단면 A', line: [[5000, -1000], [5000, 5000]], depth: 1000 });
  await run(page, 'view.create', { viewType: 'elevation', angle: 30 });
  await run(page, 'refPlane.create', { line: [[0, 1000, 0], [6000, 1000, 0]], dir: [0, 0, 1] });
  const before = await doc(page);

  await page.getByTestId('lang-en').click();
  await expect(page.getByTestId('lang-en')).toHaveClass(/on/);
  await expect(page.getByTestId('rb-wall')).toContainText('Wall');
  expect(await doc(page)).toBe(before);
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  const clean = async (where: string) => expect.soft(await korean(page), where).toEqual([]);
  await clean('처음');
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'test-results/lang-3d.png' });
  // 아래 막대가 두 줄로 접히지 않는다
  expect(await page.evaluate(() => { const y = [...document.querySelectorAll('.part-chip, .viewbar button')].map((x) => x.getBoundingClientRect()).filter((r) => r.width).map((r) => r.top); return Math.max(...y) - Math.min(...y); })).toBeLessThan(12);
  for (const [name, id] of [['벽', wall], ['바닥', floor], ['천장', ceiling], ['창', window_], ['난간', comp]] as const) {
    await pick(page, [id]);
    await clean(name);
  }
  await pick(page, [wall, floor, window_]);
  await clean('여러 개');
  await pick(page, []);
  for (const v of ['레벨 1', '단면 A', '정면도']) {
    await page.getByTestId(`browser-view-${v}`).click();
    await page.keyboard.press('Escape');
    await clean(v);
    if (v === '레벨 1') await page.screenshot({ path: 'test-results/lang-plan.png' });
  }
  await page.getByTestId('browser-view-레벨 1').click();
  for (const b of ['wall', 'floor', 'ceiling', 'window', 'component', 'inPlace']) {
    await page.getByTestId(`rb-${b}`).click();
    await clean(`도구 ${b}`);
    if (b === 'floor') await page.getByTestId('rb-cancel').click();
    else if (b === 'inPlace') {
      await page.getByTestId('rb-ip-solid').click();
      await clean('형상 스케치');
      await page.getByTestId('rb-cancel').click();
      await page.getByTestId('rb-ip-cancel').click();
    } else for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  }
  // 창들
  await page.getByTestId('rb-materials').click();
  await clean('재료');
  await page.screenshot({ path: 'test-results/lang-materials.png' });
  // 영어로 보인 이름을 건드리지 않고 나가면 저장된 이름도 그대로, 고치면 고친 대로
  const name = page.getByTestId('mt-name-벽돌');
  await expect(name).toHaveValue('Brick');
  await name.fill('Red Brick');
  await name.press('Tab');
  await expect(page.getByTestId('mt-name-Red Brick')).toHaveValue('Red Brick');
  await page.getByTestId('mt-close').click();
  await page.keyboard.press('Control+z');
  expect(await doc(page)).toBe(before);
  await pick(page, [wall]);
  await page.getByTestId('wall-edit-type').click();
  await clean('유형 편집');
  await expect(page.getByTestId('wt-name')).toHaveValue(/^Exterior Wall/);
  await page.getByTestId('wt-ok').click();
  expect(await page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'type').name, ext)).toMatch(/^외벽/);
  await page.getByTestId('knowledge-button').click();
  await page.getByTestId('kn-search').fill('drywall mortar');
  await expect(page.getByTestId('kn-wall-floor-order')).toBeVisible();
  await page.screenshot({ path: 'test-results/lang-notes.png' });
  await page.getByTestId('kn-search').fill('');
  // 서지 정보의 사람 이름만 한글
  expect.soft((await korean(page)).filter((s) => !s.includes('이규남')), '지식 노트').toEqual([]);
  await page.getByTestId('kn-close').click();
  await page.getByTestId('link-button').click();
  await clean('클로드 연결');
  await page.keyboard.press('Escape');
  await page.getByTestId('rb-family').click();
  await clean('패밀리 목록');
  await page.getByTestId('fam-edit-두 칸 창').click();
  await clean('패밀리 편집기');
  await page.screenshot({ path: 'test-results/lang-family.png' });
  await page.getByTestId('fe-cancel').click();
  await page.getByTestId('rb-ifc').click();
  // 난간의 형상을 계산하는 동안은 비어 있다
  await expect(page.locator('.dlg.show textarea')).not.toHaveValue('', { timeout: 30_000 });
  const ifc = await page.locator('.dlg.show textarea').inputValue();
  expect(ifc).toContain("'Two-Panel Window");
  // 한글은 \\X2\\ 뒤의 AC00~D7A3 (× 같은 기호는 남는다)
  const codes = [...ifc.matchAll(/\\X2\\([0-9A-F]+)\\X0\\/g)].flatMap((m) => m[1]!.match(/.{4}/g)!.map((x) => parseInt(x, 16)));
  expect(codes.filter((c) => c >= 0xac00 && c <= 0xd7a3)).toEqual([]);
  await clean('IFC');
  await page.getByTestId('ifc-close').click();

  // 새로 열어도 영어, 되돌리면 한국어. 실행 취소도 그대로
  await page.getByTestId('lang-ko').click();
  await expect(page.getByTestId('rb-wall')).toContainText('벽');
  await expect(page.getByTestId('app-stage')).toContainText('개발 중');
  await expect(page.getByTestId('browser-view-정면도')).toHaveText('정면도');
  expect(await page.evaluate(() => (window as any).__openbim.store.canUndo)).toBe(true);
  await page.screenshot({ path: 'test-results/lang-ko.png' });
  expect(errors).toEqual([]);
});

test('고른 언어를 기억하고, 스케치를 하던 중에 바꿔도 이어서 그린다', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('browser-view-레벨 1').click();
  await page.getByTestId('rb-floor').click();
  await page.getByTestId('lang-en').click();
  await expect(page.getByTestId('tab-context')).toHaveText('Draw Floor Boundary');
  expect(await korean(page)).toEqual([]);
  await page.getByTestId('rb-cancel').click();
  await page.reload();
  await expect(page.getByTestId('rb-floor')).toContainText('Floor');
  expect(await korean(page)).toEqual([]);
  for (const width of [1280, 1380, 1440, 1520, 1521, 1580, 1720, 1721, 1920, 1940, 1941, 2000, 2001, 2280, 2281, 2600, 2699, 2700]) {
    for (const mode of ['idle', 'sketch']) {
      if (mode === 'sketch') { await page.getByTestId('browser-view-레벨 1').click(); await page.getByTestId('rb-floor').click(); }
      await page.setViewportSize({ width, height: 800 });
      expect.soft(await page.evaluate(() => { const b = document.querySelector('.ribbon .bar')!; const r = Math.max(...[...b.querySelectorAll('.grp')].map((x) => x.getBoundingClientRect().right)); return [b.scrollWidth <= b.clientWidth, Math.round(b.getBoundingClientRect().right - r) > 8]; }), `${mode} ${width}`).toEqual([true, true]);
      if (mode === 'sketch') await page.getByTestId('rb-cancel').click();
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: 'test-results/lang-1280.png' });
});
