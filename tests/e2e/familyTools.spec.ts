import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// 패밀리 편집기의 보기 도구와 파일 열기·저장 (결정사항 2026-12-30 (4))

const app = <T>(page: Page, f: (o: any, a: any) => T, a?: any): Promise<T> => page.evaluate(([src, a]) => new Function('o', 'a', `return (${src})(o, a)`)((window as any).__openbim, a), [f.toString(), a] as const) as Promise<T>;
const press = async (page: Page, keys: string) => { for (const k of keys) await page.keyboard.press(k); };
const field = async (page: Page, id: string, value: string) => { const f = page.getByTestId(id); await f.fill(value); await f.press('Enter'); };
/** 편집기 화면에서 점의 자리 */
const at = (page: Page, x: number, y: number, z: number) => app(page, (o, p) => { const v = o.app.familyEditor.viewport; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen(p[0], p[1], p[2]); return [s.x + r.left, s.y + r.top] as [number, number]; }, [x, y, z]);
/** 앞(−Y)에서 */
const front = (page: Page) => app(page, (o) => { const v = o.app.familyEditor.viewport; Object.assign(v.view, { theta: -Math.PI / 2, phi: 0 }); v.fit(); });
const open = async (page: Page, name: string) => {
  await page.getByTestId('rb-family').click();
  await page.getByTestId(`fam-edit-${name}`).click();
  await expect(page.getByTestId('family-editor')).toBeVisible();
  await app(page, (o) => o.app.familyEditor.tools.whenDrawn(20000));
};
const families = (page: Page) => app(page, (o) => o.store.query().families('window').map((f: any) => f.name));

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await page.evaluate(() => { delete (window as any).showSaveFilePicker; delete (window as any).showOpenFilePicker; });
});
test.afterEach(async ({ page }) => expect((page as any).__errors).toEqual([]));

test('줄자로 창의 폭을 재고, 그동안 형상을 고르지 않는다', async ({ page }) => {
  await open(page, '고정창');
  // 옆면 마감의 모서리가 창틀에서 10 mm 옆이라 창틀만 남긴다
  await page.getByTestId('fe-form-0').click();
  await press(page, 'hi');
  await page.getByTestId('fe-view-wall').click();
  await page.keyboard.press('Escape');
  await app(page, (o) => o.app.familyEditor.tools.whenDrawn(20000));
  await front(page);
  const fe = page.getByTestId('family-editor');
  await press(page, 'me');
  await expect(page.getByTestId('fe-view-measure')).toHaveClass(/\bon\b/);
  await expect(page.getByTestId('fe-note')).toContainText('첫 점');
  const [a, b] = await app(page, (o) => { const t = o.app.familyEditor.tools; const box = o.app.familyEditor.view.boundsOf(o.app.familyEditor.elementId); return [[box.min.x, box.min.y, box.min.z], [box.max.x, box.min.y, box.min.z]]; }) as number[][];
  // 창틀의 아래 두 모서리 (폭 600)
  await page.mouse.move(...(await at(page, a![0]!, a![1]!, a![2]!)));
  await page.mouse.click(...(await at(page, a![0]!, a![1]!, a![2]!)));
  await page.mouse.move(...(await at(page, b![0]!, b![1]!, b![2]!)));
  await page.mouse.click(...(await at(page, b![0]!, b![1]!, b![2]!)));
  await expect(fe.getByTestId('measure-length')).toHaveText(/^길이600 mm$/);
  expect(await app(page, (o) => o.app.familyEditor.formId)).toBeNull();
  await page.screenshot({ path: 'test-results/fe-measure.png' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('fe-view-measure')).not.toHaveClass(/\bon\b/);
  // 프로젝트 화면의 줄자는 켜지지 않았다
  expect(await app(page, (o) => o.app.measure.on)).toBe(false);
});

test('영역 묻기: 보이는 형상과 고치는 중인 값이 클로드에게 간다', async ({ page }) => {
  await open(page, '고정창');
  await field(page, 'fe-v-W', '1400');
  await app(page, (o) => o.app.familyEditor.tools.whenDrawn(20000));
  await front(page);
  await page.getByTestId('fe-view-region').click();
  const from = await at(page, -900, 0, 2500);
  const to = await at(page, 900, 0, 800);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 3 });
  await page.mouse.up();
  const fe = page.getByTestId('family-editor');
  await expect(fe.getByTestId('region-count')).toContainText('보이는 형상');
  await page.keyboard.type('sz'); // 메모에 쓰는 글자는 단축키가 아니다
  await page.screenshot({ path: 'test-results/fe-region.png' });
  const r = app(page, (o) => { const x = o.app.familyEditor.tools.region.current(); return { memo: x.memo, view: x.data.view.name, family: x.data.family }; }) as Promise<any>;
  const got = await r;
  expect(got.memo).toBe('sz');
  expect(got.view).toContain('고정창');
  expect(got.family.type.values.W).toBe(1400);
  expect(got.family.visibleForms.map((f: any) => f.name)).toEqual(expect.arrayContaining(['유리', '창틀']));
  expect(got.family.visibleForms[0].name).toBe('유리');
  // 닫으면 없어진다
  await page.keyboard.press('Escape');
  await page.getByTestId('fe-cancel').click();
  await page.getByTestId('fe-cancel').click();
  expect(await app(page, (o) => o.app.familyEditor.tools.region.has)).toBe(false);
});

test('벽과 형상 숨기기, 단면 상자, 그리드. 패밀리의 내용은 바뀌지 않는다', async ({ page }) => {
  await open(page, '고정창');
  const forms = () => app(page, (o) => { const e = o.app.familyEditor; return { kept: e.draft.family.forms.length, shown: e.shape.own.length }; });
  const before = await forms();
  await page.getByTestId('fe-form-0').click();
  await press(page, 'hh');
  expect(await forms()).toEqual({ kept: before.kept, shown: before.shown - 1 });
  await expect(page.getByTestId('fe-view-unhide')).toHaveClass(/\bon\b/);
  await expect(page.getByTestId('fe-part-fenestration')).toBeVisible();
  await expect(page.getByTestId('fe-part-site')).toHaveCount(0); // 이 패밀리에 없는 구분
  await press(page, 'hr');
  expect(await forms()).toEqual(before);
  await page.getByTestId('fe-view-isolate').click();
  expect((await forms()).shown).toBe(1);
  await page.getByTestId('fe-view-unhide').click();

  const shown = () => app(page, (o) => { const e = o.app.familyEditor; return e.view.isShown(e.wallId); });
  expect(await shown()).toBe(true);
  await page.getByTestId('fe-view-wall').click();
  expect(await shown()).toBe(false);
  await field(page, 'fe-v-H', '1300'); // 고쳐도 숨긴 채로
  expect(await shown()).toBe(false);
  await page.getByTestId('fe-view-wall').click();

  await press(page, 'bx');
  await expect(page.locator('[data-testid^="fe-sbox-"]')).toHaveCount(6);
  // 면 하나를 눌러 값을 넣는다: 가운데에서 자르기
  const wide = await app(page, (o) => o.app.familyEditor.tools.sectionBox.box.max.x - o.app.familyEditor.tools.sectionBox.box.min.x);
  await page.locator('[data-testid="fe-sbox-1"]').click();
  await field(page, 'fe-num', String(-Math.round(wide / 2)));
  const half = await app(page, (o) => o.app.familyEditor.tools.sectionBox.box.max.x - o.app.familyEditor.tools.sectionBox.box.min.x);
  expect(Math.abs(half - wide / 2)).toBeLessThan(1);
  await app(page, (o) => o.app.familyEditor.tools.whenDrawn(20000));
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/fe-section.png' });
  await press(page, 'bx');
  await expect(page.locator('[data-testid^="fe-sbox-"]')).toHaveCount(0);

  const grid = () => app(page, (o) => o.app.familyEditor.viewport.gridState.visible);
  const was = await grid();
  await page.getByTestId('fe-view-grid').click();
  expect(await grid()).toBe(!was);
  // 고친 것은 높이 하나뿐
  expect(await app(page, (o) => o.app.familyEditor.model.undoStack.length)).toBe(1);
});

test('파일로 저장하고, 취소해도 남고, 편집기에서 다시 열어 프로젝트에 넣는다', async ({ page }) => {
  await open(page, '고정창');
  await field(page, 'fe-name', '우리 창');
  await field(page, 'fe-v-W', '1700');
  let wait = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const first = await wait;
  expect(first.suggestedFilename()).toBe('우리 창.obf');
  await expect(page.getByTestId('fe-note')).toContainText('우리 창.obf');
  const text = readFileSync((await first.path())!, 'utf8');
  expect(JSON.parse(text).types[0].values.W ?? JSON.parse(text).types[1].values.W).toBeTruthy();
  // 저장했으니 묻지 않고 닫힌다. 프로젝트는 그대로
  await page.getByTestId('fe-cancel').click();
  await expect(page.getByTestId('family-editor')).toBeHidden();
  expect(await families(page)).toEqual(['고정창', '두 칸 창']);

  const load = async (go: () => Promise<void>, body: string, name = '우리 창.obf') => {
    const chooser = page.waitForEvent('filechooser');
    await go();
    await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) });
  };
  // 다른 프로젝트에서 온 새 패밀리
  const fresh = JSON.stringify({ ...JSON.parse(text), family: { ...JSON.parse(text).family, id: '1aaaaaaaaaaaaaaaaaaaaa' } });
  await page.getByTestId('rb-family').click();
  await load(() => page.getByTestId('fam-open').click(), fresh);
  await expect(page.getByTestId('fe-title')).toContainText('우리 창');
  expect(await families(page)).toEqual(['고정창', '두 칸 창']); // 아직
  await expect(page.getByTestId('fe-undo')).toBeDisabled();
  await page.getByTestId('fe-finish').click();
  expect(await families(page)).toEqual(['고정창', '두 칸 창', '우리 창']);

  // 같은 파일을 다시 열어 고치면 그 패밀리가 바뀐다
  await page.getByTestId('rb-family').click();
  await load(() => page.getByTestId('fam-open').click(), fresh);
  await expect(page.getByTestId('fe-note')).toContainText('같은 패밀리가 바뀝니다');
  await field(page, 'fe-name', '우리 창 2');
  // 고친 것이 있으면 다른 파일을 열기 전에 한 번 묻는다
  await page.getByTestId('fe-file-open').click();
  await expect(page.getByTestId('fe-note')).toContainText('한 번 더');
  await load(() => page.getByTestId('fe-file-open').click(), '{"a":1}', 'x.obf');
  await expect(page.getByTestId('fe-note')).toContainText('패밀리 파일이 아닙니다');
  await expect(page.getByTestId('fe-title')).toContainText('우리 창 2'); // 잘못된 파일이면 고치던 것이 남는다
  await page.getByTestId('fe-finish').click();
  expect(await families(page)).toEqual(['고정창', '두 칸 창', '우리 창 2']);
});

test('본떠 만든 것을 파일로도 저장하고 완료하면, 그 파일을 불러올 때 같은 패밀리로 안다', async ({ page }) => {
  await page.getByTestId('rb-family').click();
  await page.getByTestId('fam-copy-고정창').click();
  await field(page, 'fe-name', '새 창');
  const wait = page.waitForEvent('download');
  await page.getByTestId('fe-file-save').click();
  const text = readFileSync((await (await wait).path())!, 'utf8');
  await page.getByTestId('fe-finish').click();
  expect(await families(page)).toEqual(['고정창', '두 칸 창', '새 창']);
  await app(page, (o, s) => o.app.loadFamily(s), text);
  expect(await families(page)).toEqual(['고정창', '두 칸 창', '새 창']);
});

test('파일을 고를 수 있는 브라우저에서는 같은 파일에 덮어쓴다', async ({ page }) => {
  await page.evaluate(() => {
    const w = window as any;
    w.__saves = [];
    w.__asked = 0;
    w.showSaveFilePicker = async (o: any) => {
      w.__asked++;
      const name = `${w.__asked}-${o.suggestedName}`;
      return { name, createWritable: async () => ({ write: async (d: Uint8Array) => void w.__saves.push([name, JSON.parse(new TextDecoder().decode(d)).types[0].values.W]), close: async () => {} }) };
    };
  });
  await open(page, '고정창');
  const saves = () => page.evaluate(() => (window as any).__saves.map((x: any) => x[0]));
  await page.getByTestId('fe-file-save').click();
  await expect.poll(saves).toEqual(['1-고정창.obf']);
  await field(page, 'fe-v-W', '1500');
  await page.keyboard.press('Control+s');
  await expect.poll(saves).toEqual(['1-고정창.obf', '1-고정창.obf']);
  await page.getByTestId('fe-file-save-as').click();
  await expect.poll(() => saves().then((x) => x.length)).toBe(3);
  expect((await saves())[2]).toMatch(/^2-/);
  // 다른 패밀리를 열면 새 파일
  await page.getByTestId('fe-cancel').click();
  await open(page, '두 칸 창');
  await page.getByTestId('fe-file-save').click();
  await expect.poll(saves).toContain('3-두 칸 창.obf');
});
