import { writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test, type Page } from '@playwright/test';

// 진짜 MCP 클라이언트 → 묶은 서버(dist-mcp) → 브라우저 탭. 클로드가 쓰는 길 그대로

const clients: Client[] = [];
const connect = async () => {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: ['dist-mcp/server/index.mjs'], stderr: 'ignore' }));
  clients.push(c);
  return c;
};
interface Reply {
  isError?: boolean;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
}
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => (await c.callTool({ name, arguments: args })) as unknown as Reply;
const json = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await call(c, name, args);
  expect(r.isError, r.content[0]?.text).toBeFalsy();
  return JSON.parse(r.content[0]!.text!);
};
const link = async (page: Page) => {
  await page.getByTestId('link-button').click();
  await page.getByTestId('link-toggle').click();
  await expect(page.getByTestId('link-button')).toHaveText('● 클로드 연결됨', { timeout: 10_000 });
  await expect(page.getByTestId('link-dialog')).toBeHidden();
};
const rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test.describe.configure({ mode: 'serial' });
test.beforeEach(async ({ page }) => {
  await page.goto('/');
});
test.afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
});

test('연결 → 만들기 → 읽기 → 화면 → 고치기 → 실행 취소', async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connect();
  expect(c.getInstructions()).toContain('model_overview');
  // 연결 전에도 도구는 보이고, 부르면 방법을 알려 준다
  expect((await c.listTools()).tools.map((t) => t.name)).toContain('inPlace_create');
  const before = await call(c, 'model_overview');
  expect(before.isError).toBe(true);
  expect(before.content[0]!.text).toContain('클로드 연결');

  await page.getByTestId('link-button').click();
  await page.screenshot({ path: 'test-results/link-dialog.png' });
  await page.getByTestId('link-close').click();
  await link(page);
  const o = await json(c, 'model_overview');
  expect(o.elementCount).toBe(0);
  const levelId = o.levels[0].id;

  const slab = await json(c, 'inPlace_create', { levelId, name: '판', baseOffset: 100, forms: [{ profile: rect(0, 0, 4000, 3000), end: 200 }, { void: true, profile: rect(500, 500, 1500, 1500), start: -10, end: 210 }] });
  expect(slab.elements[0]).toMatchObject({ name: '판', volumeM3: 2.2, bbox: { min: [0, 0, 100], max: [4000, 3000, 300] } });
  await expect(page.getByTestId('toast')).toContainText('클로드: 모델 인플레이스 만들기');
  const rail = await json(c, 'inPlace_create', { levelId, name: '난간', forms: [{ kind: 'sweep3d', path: { points: [[0, 0, 1200], [4000, 0, 1200], [4000, 3000, 2200]] }, profile: rect(-30, -20, 30, 20) }] });
  expect(rail.elements[0].bbox.max[2]).toBeGreaterThan(2200);

  // 화면: 사용자 카메라는 그대로
  const cam = () => page.evaluate(() => { const v = (window as any).__openbim.viewport.view; return [v.theta, v.phi, v.halfHeight, ...v.target.toArray()]; });
  const was = await cam();
  const front = await call(c, 'view_capture', { view: 'front' });
  expect(front.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
  const iso = await call(c, 'view_capture', { ids: [rail.result.elementId] });
  expect(iso.content[0]!.data).not.toBe(front.content[0]!.data);
  expect(await cam()).toEqual(was);
  writeFileSync('test-results/mcp-front.png', Buffer.from(front.content[0]!.data!, 'base64'));
  writeFileSync('test-results/mcp-iso.png', Buffer.from(iso.content[0]!.data!, 'base64'));

  // 고치기 · 선택 · 틀린 인자
  const id = slab.result.elementId;
  expect((await json(c, 'elements_move', { ids: [id], delta: [0, 0, 50] })).elements[0].bbox.min[2]).toBe(150);
  expect((await json(c, 'element_get', { ids: [id] })).elements[0].recipe.forms).toHaveLength(2);
  await json(c, 'selection_set', { ids: [id] });
  await expect(page.getByTestId('props')).toContainText('2.2000 m³');
  const bad = await call(c, 'inPlace_create', { levelId, forms: [{ profile: [[0, 0], [1, 1]], end: 5 }] });
  expect(bad.isError).toBe(true);
  expect(bad.content[0]!.text).toContain('프로파일 점이 3개 미만');
  expect((await json(c, 'history_undo')).undone).toBe('이동');
  expect((await json(c, 'model_overview')).elements.find((e: { id: string }) => e.id === id).bbox.min[2]).toBe(100);

  // 사용자가 편집 중이면 바꾸지 않는다
  await page.getByTestId('rb-inPlace').click();
  const busy = await call(c, 'elements_delete', { ids: [id] });
  expect(busy.isError).toBe(true);
  expect(busy.content[0]!.text).toContain('편집 중');
  expect((await json(c, 'model_overview')).userIsEditing).toBe(true);
  await page.getByTestId('rb-ip-cancel').click();
  // 사용자가 클로드의 작업을 실행 취소할 수 있다
  await page.keyboard.press('Control+z');
  expect((await json(c, 'model_overview')).elementCount).toBe(1);

  // 끊으면 더 못 부른다
  await page.getByTestId('link-button').click();
  await page.getByTestId('link-toggle').click();
  await expect(page.getByTestId('link-button')).toHaveText('클로드 연결');
  expect((await call(c, 'model_overview')).isError).toBe(true);
});

test('사용법을 찾아 읽고, 새 업데이트는 한 번만 알린다', async ({ page }) => {
  // 전에 쓰던 사람: 아주 옛날 것까지만 봄
  await page.evaluate(() => localStorage.setItem('openbim-kr.updates', JSON.stringify({ person: '2026-12-29-06', claude: '2026-12-29-07' })));
  await page.reload();
  const c = await connect();
  await link(page);
  const first = await json(c, 'model_overview');
  expect(first.whatsNew.updates.length).toBeGreaterThan(0);
  expect(first.whatsNew.updates.every((u: { title: string }) => !u.title.includes('절단의 순서'))).toBe(true); // 이미 알려 준 것
  expect((await json(c, 'model_overview')).whatsNew).toBeUndefined();
  expect((await json(c, 'manual_read')).contents.length).toBeGreaterThan(20);
  expect((await json(c, 'manual_read', { id: 'about' })).limits.length).toBeGreaterThan(0);
  expect(c.getInstructions()).toContain('"about"');
  const rail = await json(c, 'manual_read', { query: '난간' });
  expect(rail.sections[0].steps.length).toBeGreaterThan(0);
  expect((await json(c, 'manual_read', { id: 'claude-connect' })).title).toBe('클로드 연결하기');
  expect((await json(c, 'manual_read', { query: '없는낱말' })).found).toBe(0);
  expect((await json(c, 'updates_list', { limit: 2 })).updates).toHaveLength(2);
});

test('사용자가 그린 영역을 읽는다', async ({ page }) => {
  test.setTimeout(90_000);
  const c = await connect();
  await link(page);
  const none = await call(c, 'region_get');
  expect(none.isError).toBe(true);
  expect(none.content[0]!.text).toContain('[영역 묻기]');
  const levelId = (await json(c, 'model_overview')).levels[0].id;
  const id = (await json(c, 'extrusion_create', { levelId, profile: rect(-3000, -3000, 3000, 3000), height: 3000 })).result.elementId;
  const b = (await page.locator('.viewport canvas').first().boundingBox())!;
  await page.getByTestId('view-region').click();
  await page.mouse.move(b.x + b.width / 2 - 60, b.y + b.height / 2 - 60);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2 + 60, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.type('이 면은 뭐야?');
  await expect(page.getByTestId('region-panel')).toContainText('클로드에게');
  expect((await json(c, 'model_overview')).hasRegion).toBe(true);
  const r = await call(c, 'region_get');
  expect(r.content.map((x) => x.type)).toEqual(['text', 'image', 'image']);
  const data = JSON.parse(r.content[0]!.text!);
  expect(data).toMatchObject({ memo: '이 면은 뭐야?', omitted: 0, elements: [{ id, ifcClass: 'IfcBuildingElementProxy' }] });
  expect(data.note).toBeUndefined();
  writeFileSync('test-results/region-whole.png', Buffer.from(r.content[1]!.data!, 'base64'));
  // 클로드가 고친 뒤에는 같은 자리를 다시 그려 준다
  await json(c, 'elements_move', { ids: [id], delta: [0, 0, 500] });
  const again = JSON.parse((await call(c, 'region_get')).content[0]!.text!);
  expect(again.note).toContain('다시 그림');
  expect(again.elements[0].bbox.min[2]).toBe(500);
});

test('패밀리 편집기가 열려 있으면 거기에 그린 영역과 화면을 받고, 고치지는 못한다', async ({ page }) => {
  test.setTimeout(90_000);
  const c = await connect();
  await link(page);
  const project = await call(c, 'view_capture', { view: 'front' });
  await page.getByTestId('rb-family').click();
  await page.getByTestId('fam-edit-고정창').click();
  const none = await call(c, 'region_get');
  expect(none.isError).toBe(true);
  const w = page.getByTestId('fe-v-W');
  await w.fill('900');
  await w.press('Enter');
  const front = await call(c, 'view_capture', { view: 'front' });
  expect(front.content[1]!.text).toContain('패밀리 편집기');
  expect(front.content[0]!.data).not.toBe(project.content[0]!.data);
  const b = (await page.locator('.fe-view canvas').first().boundingBox())!;
  await page.getByTestId('fe-view-region').click();
  await page.mouse.move(b.x + 60, b.y + 60);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 60, b.y + b.height - 60, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.type('유리가 너무 두꺼워?');
  expect((await json(c, 'model_overview')).hasRegion).toBe(true);
  const r = await call(c, 'region_get');
  expect(r.content.map((x) => x.type)).toEqual(['text', 'image', 'image']);
  const data = JSON.parse(r.content[0]!.text!);
  expect(data.memo).toBe('유리가 너무 두꺼워?');
  expect(data.editing).toContain('임시 문서');
  expect(data.family.type.values.W).toBe(900);
  expect(data.family.visibleForms.map((f: any) => f.name)).toContain('유리');
  const familyId = (await json(c, 'model_overview')).families.find((f: any) => f.name === '고정창').id;
  expect((await call(c, 'familyType_create', { familyId, name: 'x' })).isError).toBe(true);
});

test('평면도에서도 다른 방향 화면을 받고, 서버 둘이 같은 탭을 쓴다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.getByTestId('link-button').click();
  await page.getByTestId('link-toggle').click();
  await expect(page.getByTestId('link-button')).toHaveText('클로드 기다리는 중…'); // 서버가 나중에 떠도 됨
  await page.keyboard.press('Escape');
  const a = await connect();
  await expect(page.getByTestId('link-button')).toHaveText('● 클로드 연결됨', { timeout: 10_000 });
  const b = await connect();
  await expect.poll(async () => (await call(b, 'model_overview')).isError ?? false, { timeout: 10_000 }).toBe(false);
  const levelId = (await json(a, 'model_overview')).levels[0].id;
  await json(b, 'extrusion_create', { levelId, profile: rect(0, 0, 1000, 1000), height: 3000 });
  expect((await json(a, 'model_overview')).elementCount).toBe(1);
  await page.getByTestId('browser-view-레벨 1').dblclick();
  const cap = await call(a, 'view_capture', { view: 'iso' });
  writeFileSync('test-results/mcp-plan-iso.png', Buffer.from(cap.content[0]!.data!, 'base64'));
  expect(await page.evaluate(() => (window as any).__openbim.viewport.clipBox !== null)).toBe(true); // 평면도 절단은 그대로
  // 먼저 뜬 서버가 끝나도 이어진다
  await a.close();
  await expect.poll(async () => (await call(b, 'model_overview')).isError ?? false, { timeout: 15_000 }).toBe(false);
  await expect(page.getByTestId('link-button')).toHaveText('● 클로드 연결됨');
});

test('실 나누기: 클로드가 안을 내고, 사용자가 고르고 고쳐 받아들인다', async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connect();
  await link(page);
  const o = await json(c, 'model_overview');
  const levelId = o.levels[0].id;
  const typeOf = (n: string) => o.types.find((t: any) => t.wallLayers && t.name.startsWith(n)).id;
  const mat = (n: string) => o.materials.find((m: any) => m.name === n).id;
  const wall = (n: string, pts: number[][]) => json(c, 'wall_create', { levelId, typeId: typeOf(n), lines: pts.slice(1).map((b, i) => ({ a: pts[i], b })) });
  await wall('외벽', [[-150, -150], [-150, 6150], [10150, 6150], [10150, -150], [-150, -150]]);
  await wall('내벽', [[4000, 6150], [4000, 2500], [-150, 2500]]);
  await wall('칸막이', [[6500, -150], [6500, 2000]]);
  await wall('칸막이', [[6500, 6150], [6500, 4200]]);
  for (const [n, p] of [['일반석재', rect(0, 0, 1800, 2400)], ['지정마루', [[1800, 0], [10000, 0], [10000, 6000], [0, 6000], [0, 2400], [1800, 2400]]]] as const) {
    const { result } = await json(c, 'floorType_create', { name: n, layers: [{ material: mat(n), thickness: 20, part: 'interior' }] });
    await json(c, 'floor_create', { levelId, typeId: result.typeId, profiles: [{ profile: p }] });
  }

  const { areas } = await json(c, 'room_candidates', { levelId });
  expect(areas).toHaveLength(2);
  const [big, bed] = areas;
  expect(big.candidates[0]).toMatchObject({ no: 1, recommended: true, reasons: ['floorFinish'] });
  // 면적표: 실이 없으면 모두 실 없는 자리
  const areasNow = await json(c, 'area_table', {});
  expect(areasNow).toMatchObject({ total: 0, checks: 2, levels: [{ levelId, rooms: [] }] });
  expect(areasNow.levels[0].withoutRoom).toHaveLength(2);
  const neck = big.candidates.find((x: any) => x.reasons.includes('neck')).no;

  // 이름이 빠진 안은 나뉜 자리를 알려 주고 아무것도 보이지 않는다
  const option = (title: string, splits: number[], rooms: object[], more = {}) => ({ title, reason: '현관만 바닥이 석재라 마감표에서 따로 적는 것이 좋음', confidence: 'high', splits, rooms, ...more });
  const bad = await call(c, 'room_propose', { levelId, areas: [{ at: big.at, options: [option('나누기', [1], [{ at: [900, 1200], name: '현관' }])] }] });
  expect(bad.isError).toBe(true);
  expect(JSON.parse(bad.content[0]!.text!).parts).toHaveLength(2);
  expect((await call(c, 'room_propose', { levelId, areas: [] })).isError).toBe(true);
  await expect(page.getByTestId('proposal-notice')).toBeHidden();

  const living = { at: [5200, 1200], name: '거실·주방', habitable: true };
  const hall = { at: [900, 1200], name: '현관', reason: '출입문 쪽이고 바닥이 석재' };
  const r = await json(c, 'room_propose', { levelId, areas: [
    { at: big.at, options: [option('현관만 나누기', [1], [hall, living]), option('주방도 나누기', [1, neck], [hall, { ...living, name: '거실' }, { at: [8500, 3000], name: '주방 및 식당', habitable: true }], { confidence: 'low', reason: '주방의 마감이 거실과 같아 칸막이 끝에서 나눔' })] },
    { at: bed.at, options: [option('그대로', [], [{ at: bed.at, name: '침실', habitable: true }], { reason: '벽으로 막힌 방' })] },
  ] });
  expect(r.proposals[0].options.map((x: any) => x.rooms.length)).toEqual([2, 3]);
  // 모델은 그대로
  expect((await json(c, 'model_overview')).rooms).toEqual([]);

  // 3D 화면에서는 띠로 알리고, [보기]를 누르면 평면도로 간다
  await expect(page.getByTestId('proposal-notice')).toContainText('2곳');
  await page.getByTestId('proposal-show').click();
  await expect(page.getByTestId('proposal-notice')).toBeHidden();
  await expect(page.getByTestId('room-proposal')).toHaveCount(2);
  await page.evaluate(() => { const v = (window as any).__openbim.viewport; v.view.target.set(5000, 3000, 0); v.view.halfHeight = 4300; v.updateCamera(); });
  await expect(page.getByTestId('proposal-title').first()).toHaveText('현관만 나누기');
  await page.getByTestId('proposal-option').nth(1).click();
  await expect(page.getByTestId('proposal-low')).toBeVisible();
  await expect(page.getByTestId('room-proposal').first()).toContainText('주방 및 식당');
  await page.screenshot({ path: 'test-results/room-proposal.png' });
  await page.getByTestId('proposal-name').nth(1).fill('가족실');
  await page.getByTestId('proposal-name').nth(1).press('Enter');
  await expect(page.getByTestId('room-proposal').first()).toContainText('가족실');

  await page.getByTestId('proposal-accept').first().click();
  await expect(page.getByTestId('room-label')).toHaveCount(3);
  await expect(page.getByTestId('room-line')).toHaveCount(2);
  await expect(page.getByTestId('room-proposal')).toHaveCount(1);
  expect((await json(c, 'model_overview')).rooms.map((x: any) => x.name).sort()).toEqual(['가족실', '주방 및 식당', '현관']);
  // 실행 취소하면 제안이 다시 보여 다른 안을 고를 수 있다
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('room-label')).toHaveCount(0);
  await expect(page.getByTestId('room-proposal')).toHaveCount(2);
  await page.getByTestId('proposal-option').nth(0).click();
  await page.getByTestId('proposal-accept-all').click();
  await expect(page.getByTestId('room-label')).toHaveCount(3);
  await expect(page.getByTestId('room-proposal')).toHaveCount(0);
  // 정한 실은 다시 나누지 않는다
  const again = await call(c, 'room_propose', { levelId, areas: [{ at: bed.at, options: [option('다시', [], [{ at: bed.at, name: '방' }])] }] });
  expect(again.content[0]!.text).toContain('taken');

  // 벽이 바뀌어 맞지 않게 된 제안은 접고 알린다
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('room-proposal')).toHaveCount(2);
  const side = (await json(c, 'model_overview')).elements.filter((e: any) => e.recipe === 'wall')[4].id;
  await page.evaluate((id) => (window as any).__openbim.executor.execute({ command: 'elements.move', args: { ids: [id], delta: [500, 0] } }), side);
  await expect(page.getByTestId('room-proposal')).toHaveCount(0);
  await expect(page.getByTestId('toast')).toContainText('접었');
  await page.screenshot({ path: 'test-results/room-proposal-stale.png' });

  // 연결되어 있으면 부탁할 문장을 복사한다. 클로드의 제안이 있는 자리는 규칙이 덮지 않는다
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => (window as any).__openbim.store.undo());
  await expect(page.getByTestId('room-proposal')).toHaveCount(2);
  await page.getByTestId('rb-room').click();
  await page.getByTestId('room-split').click();
  await expect(page.getByTestId('split-ask')).toHaveValue(/레벨 1의 실을 나누고/);
  await page.screenshot({ path: 'test-results/split-linked.png' });
  await page.getByTestId('split-copy').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('레벨 1의 실을');
  await page.getByTestId('room-split').click();
  await page.getByTestId('split-rule').click();
  await expect(page.getByTestId('proposal-by')).toHaveText(['레벨 1 · 클로드', '레벨 1 · 클로드']);
});
