import { expect, test, type Page } from '@playwright/test';

// 편집기 조작 테스트: 실제 마우스·키보드 입력으로 스케치 → 명령 → 모델을 확인한다.

const app = (page: Page) => page.evaluate(() => (window as any).__openbim.app);
const count = (page: Page) => page.evaluate(() => (window as any).__openbim.store.query().all('element').length);
const undoLabel = (page: Page) => page.evaluate(() => (window as any).__openbim.store.undoLabel ?? null);

/** 평면 시점으로 고정 (뷰큐브 '위'와 같음) */
async function planView(page: Page, cx = 6000, cy = 3000, half = 7000) {
  await page.evaluate(([x, y, h]) => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 2;
    v.view.phi = Math.PI / 2 - 1e-4;
    v.view.target.set(x, y, 0);
    v.view.halfHeight = h;
    v.updateCamera();
  }, [cx, cy, half]);
}

/** 모델 좌표 → 페이지 좌표 */
async function screen(page: Page, x: number, y: number, z = 0) {
  return page.evaluate(([x, y, z]) => {
    const v = (window as any).__openbim.viewport;
    const r = v.canvas.getBoundingClientRect();
    const q = v.toScreen(x, y, z);
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y, z]);
}

async function typeValue(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

const rb = (page: Page, id: string) => page.getByTestId(`rb-${id}`).click();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  (page as any).__errors = errors;
  await page.goto('/');
  await planView(page);
});

test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('직사각형을 숫자로 그려 완료 → 요소 1개, 실행 취소 1단계', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 익스트루전 작성');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await expect(page.getByTestId('prop-loops')).toContainText('1개');
  await rb(page, 'finish');
  expect(await count(page)).toBe(1);
  expect(await undoLabel(page)).toBe('익스트루전 만들기');
  await expect(page.getByTestId('prop-footprintArea')).toContainText('12.0000 m²');
  await page.keyboard.press('Control+z');
  expect(await count(page)).toBe(0);
  await page.keyboard.press('Control+y');
  expect(await count(page)).toBe(1);
});

test('호·원·다각형·모깎기·간격띄우기 → 바깥 경계마다 요소(품은 루프는 구멍), 명령 1회', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  // 직사각형 + 한 모서리 모깎기
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  // 모깎기 호: 위 변 → 오른쪽 변, 반지름은 숫자로
  await rb(page, 'tool-fillet');
  for (const [x, y] of [[2000, 3000], [4000, 1500]] as const) {
    const q = await screen(page, x, y);
    await page.mouse.move(q.x, q.y);
    await page.mouse.click(q.x, q.y);
  }
  await typeValue(page, '300');
  await expect(page.getByTestId('toast')).toHaveText('R 300 모깎기');
  // 바깥쪽 간격띄우기 (아래 변 바로 밖에서 Tab = 이어진 선 전체)
  await rb(page, 'tool-offset');
  const below = await screen(page, 2000, -15);
  await page.mouse.move(below.x, below.y);
  await page.keyboard.press('Tab');
  await page.mouse.click(below.x, below.y);
  await expect(page.getByTestId('toast')).toHaveText('100 mm 간격띄우기');
  // 원
  await rb(page, 'tool-circle');
  await typeValue(page, '8000,1500');
  await typeValue(page, '1000');
  // 선 → 호(반지름 입력) → 선으로 D자형, Enter로 닫기
  await rb(page, 'tool-line');
  await typeValue(page, '11000,0');
  await typeValue(page, '15000,0');
  await rb(page, 'tool-arc');
  await typeValue(page, '15000,3000');
  await typeValue(page, '2000');
  await rb(page, 'tool-line');
  await typeValue(page, '11000,3000');
  await page.keyboard.press('Enter');
  // 정육각형
  await rb(page, 'tool-polygon');
  await typeValue(page, '0,6000');
  await typeValue(page, '1000');
  await expect(page.getByTestId('prop-loops')).toContainText('5개');
  // 스케치 안 실행 취소·다시 실행
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('prop-loops')).toContainText('4개');
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('prop-loops')).toContainText('5개');

  await rb(page, 'finish');
  // 바깥 간격띄우기 루프가 원래 직사각형을 품으므로 직사각형은 구멍이 된다(두께 100 고리) → 요소 넷
  expect(await count(page)).toBe(4);
  const arcs = await page.evaluate(() =>
    (window as any).__openbim.store
      .query()
      .all('element')
      .map((e: any) => `${e.recipe.profile.arcs?.length ?? 0}/${e.recipe.profile.holes?.map((h: any) => h.arcs?.length ?? 0).join(',') ?? '-'}`)
      .sort(),
  );
  expect(arcs).toEqual(['0/-', '1/-', '1/1', '2/-']); // 정육각형, D자, 고리(바깥 호 1 / 구멍 호 1), 원
  await page.keyboard.press('Control+z');
  expect(await count(page)).toBe(0); // 네 개가 실행 취소 1단계
});

test('그립 클릭으로 높이 입력, 속성창으로 높이 변경', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await typeValue(page, '0,0');
  await typeValue(page, '3000,3000');
  await rb(page, 'finish');
  // 3D 시점에서 윗면 그립 클릭 → +500
  await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 4;
    v.view.phi = 0.5;
    v.updateCamera();
    v.fit();
  });
  const grip = page.getByTestId('grip-top');
  await expect(grip).toBeVisible();
  await grip.click();
  await typeValue(page, '500');
  await expect(page.getByTestId('prop-height')).toHaveValue('3500.00');
  expect(await undoLabel(page)).toBe('익스트루전 편집');
  await page.getByTestId('prop-height').fill('2400');
  await page.getByTestId('prop-height').press('Enter');
  await expect(page.getByTestId('prop-height')).toHaveValue('2400.00');
  expect(await undoLabel(page)).toBe('속성 변경');
});

test('더블클릭 스케치 편집: 꼭짓점 드래그 후 완료하면 같은 요소가 바뀐다', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await rb(page, 'finish');
  const id = await page.evaluate(() => (window as any).__openbim.app.selected);
  const inside = await screen(page, 2000, 1500, 3000);
  await page.mouse.dblclick(inside.x, inside.y);
  await expect(page.getByTestId('tab-context')).toHaveText('수정 | 익스트루전 편집');
  const v = await screen(page, 4000, 3000);
  const to = await screen(page, 5000, 3000);
  await page.mouse.move(v.x, v.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await rb(page, 'finish');
  const outer = await page.evaluate((id) => (window as any).__openbim.store.query().get(id, 'element').recipe.profile.outer, id);
  expect(outer).toContainEqual([5000, 3000]);
  expect(await count(page)).toBe(1);
  expect(await undoLabel(page)).toBe('익스트루전 편집');
});

test('IFC 내보내기: 호는 IfcIndexedPolyCurve로', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-circle');
  await typeValue(page, '0,0');
  await typeValue(page, '1000');
  await rb(page, 'finish');
  await rb(page, 'ifc');
  await expect(page.getByTestId('ifc-dialog')).toBeVisible();
  const text = await page.getByTestId('ifc-text').inputValue();
  expect(text).toContain("FILE_SCHEMA(('IFC4'))");
  expect(text.match(/IFCARCINDEX\(/g)).toHaveLength(2);
  await expect(page.getByTestId('ifc-download')).toHaveAttribute('download', /\.ifc$/);
  await page.getByTestId('ifc-close').click();
  await expect(page.getByTestId('ifc-dialog')).toBeHidden();
});

// ── 작업 5 나머지: 우클릭 끝내기, 모깎기 호(두 선), 중심-끝 호, 접선 끝 호, 선 선택 ──

const sketchCounts = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__openbim.app.sketch.session.state;
    return { loops: s.loops.length, opens: s.opens.length, chain: s.chain.length };
  });

async function clickAt(page: Page, x: number, y: number, button: 'left' | 'right' = 'left') {
  const p = await screen(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y, { button });
}

test('우클릭으로 선 끝내기 → 열린 선 둘을 모깎기 호로 이어 닫기', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-line');
  await typeValue(page, '0,0');
  await typeValue(page, '3000,0');
  await clickAt(page, 3000, 800, 'right');
  await expect(page.getByTestId('toast')).toHaveText('선 끝냄 — 열린 선으로 남음');
  expect(await sketchCounts(page)).toEqual({ loops: 0, opens: 1, chain: 0 });
  await typeValue(page, '4000,1000');
  await typeValue(page, '4000,3000');
  await typeValue(page, '0,3000');
  await typeValue(page, '0,1000');
  await clickAt(page, 2000, 2000, 'right');
  await expect(page.getByTestId('prop-opens')).toContainText('2개');
  // 닫히지 않은 채로 [완료] → 거부, 스케치는 그대로
  await rb(page, 'finish');
  await expect(page.getByTestId('toast')).toContainText('닫히지 않은 선이 2개');
  expect(await count(page)).toBe(0);
  // 모깎기 호: 아래 선 → 오른쪽 선 (교점까지 늘여 이음), 다시 아래 선 → 왼쪽 선 (닫힘)
  await rb(page, 'tool-fillet');
  await clickAt(page, 1500, 0);
  await expect(page.getByTestId('toast')).toHaveText('두 번째 선을 클릭하세요');
  await clickAt(page, 4000, 2000);
  await typeValue(page, '300'); // 반지름 조정 단계에서 숫자 = 반지름
  expect(await sketchCounts(page)).toEqual({ loops: 0, opens: 1, chain: 0 });
  await clickAt(page, 1000, 0);
  await clickAt(page, 0, 2000);
  await typeValue(page, '300');
  expect(await sketchCounts(page)).toEqual({ loops: 1, opens: 0, chain: 0 });
  await rb(page, 'finish');
  expect(await count(page)).toBe(1);
  const arcs = await page.evaluate(() => (window as any).__openbim.store.query().all('element')[0].recipe.profile.arcs.length);
  expect(arcs).toBe(2);
});

test('중심-끝 호: 커서를 돌린 방향으로 반원, 선으로 이어 닫기', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-arcCenter');
  await clickAt(page, 8000, 1500);
  await clickAt(page, 9000, 1500);
  for (let a = 15; a <= 180; a += 15) {
    const p = await screen(page, 8000 + 1000 * Math.cos((a * Math.PI) / 180), 1500 + 1000 * Math.sin((a * Math.PI) / 180));
    await page.mouse.move(p.x, p.y);
  }
  await clickAt(page, 7000, 1500);
  expect(await sketchCounts(page)).toEqual({ loops: 0, opens: 1, chain: 0 });
  await rb(page, 'tool-line');
  await typeValue(page, '7000,1500');
  await typeValue(page, '9000,1500');
  await clickAt(page, 8000, 0, 'right');
  expect(await sketchCounts(page)).toEqual({ loops: 1, opens: 0, chain: 0 });
  await rb(page, 'finish');
  // 반원이 위쪽(반시계)으로 그려졌는지: 면적 = π·1000²/2, 호 중간점 y > 1500
  const el = await page.evaluate(() => (window as any).__openbim.store.query().all('element')[0].recipe.profile);
  expect(el.arcs).toHaveLength(1);
  expect(el.arcs[0].mid[1]).toBeGreaterThan(2400);
  await expect(page.getByTestId('prop-footprintArea')).toContainText('1.5708 m²');
});

test('접선 끝 호: 선에서 이어 반원, Enter로 닫기 · 선 선택으로 같은 외곽 복사', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-line');
  await typeValue(page, '0,0');
  await typeValue(page, '2000,0');
  await rb(page, 'tool-arcTangent');
  await clickAt(page, 2000, 2000);
  await rb(page, 'tool-line');
  await typeValue(page, '0,2000');
  await page.keyboard.press('Enter');
  expect(await sketchCounts(page)).toEqual({ loops: 1, opens: 0, chain: 0 });
  await rb(page, 'finish');
  expect(await count(page)).toBe(1);
  await expect(page.getByTestId('prop-footprintArea')).toContainText(`${((4e6 + (Math.PI * 1e6) / 2) / 1e6).toFixed(4)} m²`);

  // 선 선택: 방금 만든 요소의 모서리 네 개를 골라 같은 외곽의 새 요소
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-pick');
  for (const [x, y] of [[1000, 0], [3000, 1000], [1000, 2000], [0, 1000]] as const) await clickAt(page, x, y);
  expect(await sketchCounts(page)).toEqual({ loops: 1, opens: 0, chain: 0 });
  await rb(page, 'finish');
  expect(await count(page)).toBe(2);
  const areas = await page.evaluate(() => {
    const { store } = (window as any).__openbim;
    return store.query().all('element').map((e: any) => Math.round(store.query().derived(e, store.registry).footprintArea));
  });
  expect(areas[0]).toBe(areas[1]);
});

test('모깎기 호: 두 선을 고른 뒤 마우스로 반지름 조정, 접점이 따라 움직임', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-rect');
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await rb(page, 'tool-fillet');
  await clickAt(page, 2000, 3000);
  await clickAt(page, 4000, 1500);
  await expect(page.getByTestId('status-hint')).toContainText('마우스로 반지름 조정');
  // 이등분선을 따라 안쪽으로: 꼭짓점에서 s만큼 → R = s / (√2 − 1), 스냅 10 mm
  const tip = async (s: number) => {
    const q = await screen(page, 4000 - s * Math.SQRT1_2, 3000 - s * Math.SQRT1_2);
    await page.mouse.move(q.x, q.y, { steps: 3 });
  };
  await tip(200);
  const r1 = await page.evaluate(() => (window as any).__openbim.app.sketch.filletPair.R);
  expect(Math.abs(r1 - 200 / (Math.SQRT2 - 1))).toBeLessThan(10);
  await tip(600);
  const r2 = await page.evaluate(() => (window as any).__openbim.app.sketch.filletPair.R);
  expect(r2).toBeGreaterThan(r1 * 2.5);
  // 확정 클릭: 접점은 꼭짓점에서 R만큼 떨어진 두 변 위
  const q = await screen(page, 4000 - 600 * Math.SQRT1_2, 3000 - 600 * Math.SQRT1_2);
  await page.mouse.click(q.x, q.y);
  const loop = await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.loops[0]);
  const R = Math.round(r2 * 100) / 100;
  // 반시계 루프: 오른쪽 변의 접점(호 시작, 벌지) → 위 변의 접점
  expect(loop.some((v: number[]) => v[0] === 4000 && v[1] === 3000 - R && v[2])).toBe(true);
  expect(loop).toContainEqual([4000 - R, 3000]);
});

test('코너로 자르기/연장(TR): 지나친 선은 클릭한 쪽을 남기고, 모자란 선은 늘여 한 점에서', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-line');
  // ㄱ자로 만날 두 선: 가로선은 교점(x=3000)을 지나치고, 세로선은 위에서 모자람
  await typeValue(page, '0,0');
  await typeValue(page, '5000,0');
  await clickAt(page, 2000, -1000, 'right');
  await typeValue(page, '3000,1000');
  await typeValue(page, '3000,4000');
  await clickAt(page, 2000, -1000, 'right');
  await rb(page, 'tool-trim');
  await clickAt(page, 1000, 0); // 왼쪽을 남김
  await clickAt(page, 3000, 2500);
  await expect(page.getByTestId('toast')).toHaveText('코너로 자르기/연장');
  const opens = await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.opens);
  expect(opens).toHaveLength(1);
  expect(opens[0].map((v: number[]) => [v[0], v[1]])).toEqual([
    [0, 0],
    [3000, 0],
    [3000, 4000],
  ]);
  // 이미 만난 두 변은 그대로
  await clickAt(page, 1000, 0);
  await clickAt(page, 3000, 2500);
  await expect(page.getByTestId('toast')).toHaveText('두 선이 이미 한 점에서 만납니다');
});

test('선 강조: 마우스를 올린 선은 연하게, 고른 선은 진하게 (코너로 자르기·수정)', async ({ page }) => {
  // 강조 굵은 선(Line2)의 선 굵기 목록
  const widths = () =>
    page.evaluate(() =>
      (window as any).__openbim.app.sketch.group.children.filter((c: any) => c.isLine2).map((c: any) => c.material.linewidth).sort((a: number, b: number) => a - b),
    );
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await rb(page, 'tool-line');
  await typeValue(page, '0,0');
  await typeValue(page, '5000,0');
  await clickAt(page, 2000, -1000, 'right');
  await typeValue(page, '3000,1000');
  await typeValue(page, '3000,4000');
  await clickAt(page, 2000, -1000, 'right');
  await rb(page, 'tool-trim');
  const p = await screen(page, 1000, 0);
  await page.mouse.move(p.x, p.y);
  expect(await widths()).toEqual([2, 7]); // 사전 강조
  await page.mouse.click(p.x, p.y);
  const far = await screen(page, 8000, 6000);
  await page.mouse.move(far.x, far.y);
  expect(await widths()).toEqual([3, 12]); // 고른 선
  const q = await screen(page, 3000, 2500);
  await page.mouse.move(q.x, q.y);
  expect(await widths()).toEqual([2, 3, 7, 12]); // 고른 선 + 두 번째 선 사전 강조
  await page.screenshot({ path: 'test-results/line-highlight.png' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // 수정 도구: 곡선 위에 올리면 곡선 전체 사전 강조, 클릭하면 고른 강조
  await rb(page, 'tool-modify');
  await page.mouse.move(q.x, q.y);
  expect(await widths()).toEqual([2, 7]);
  await page.mouse.click(q.x, q.y);
  expect(await widths()).toEqual([3, 12]);
});

test('구멍: 직사각형 안에 원·사각형 → 구멍 둘 뚫린 요소 하나, 스케치 편집에서 구멍을 지우면 메워짐', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await typeValue(page, '0,0');
  await typeValue(page, '6000,4000');
  await typeValue(page, '1000,1000'); // 안쪽 사각형 = 구멍 (두 번째 입력은 너비,높이)
  await typeValue(page, '1000,2000');
  await rb(page, 'tool-circle');
  await typeValue(page, '4500,2000'); // 안쪽 원 = 구멍
  await typeValue(page, '800');
  await rb(page, 'finish');
  expect(await count(page)).toBe(1);
  await expect(page.getByTestId('prop-holes')).toContainText('2개');
  const net = (24 - 2 - Math.PI * 0.64).toFixed(4);
  await expect(page.getByTestId('prop-footprintArea')).toContainText(`${net} m²`);
  // 3D로 확인 (스크린샷)
  await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    v.view.theta = -Math.PI / 3;
    v.view.phi = Math.PI / 4;
    v.view.target.set(3000, 2000, 1500);
    v.view.halfHeight = 5000;
    v.updateCamera();
  });
  await page.screenshot({ path: 'test-results/holes-3d.png' });
  await planView(page);
  // 스케치 편집: 루프 셋(바깥 + 구멍 둘)이 다시 나온다
  await rb(page, 'editModel');
  expect(await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.loops.length)).toBe(3);
  // 사각 구멍을 골라 지우고 완료 → 구멍 하나 (선은 변 단위로 골라지므로 Tab으로 이어진 선 전체)
  const p = await screen(page, 1000, 2000);
  await page.mouse.move(p.x, p.y);
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('status-hint')).toContainText('이어진 선 모두');
  await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId('status-hint')).toContainText('선 4개 선택됨');
  await page.keyboard.press('Delete');
  await rb(page, 'finish');
  await expect(page.getByTestId('prop-holes')).toContainText('1개');
});

test('구멍: 닿거나 겹친 닫힌 루프는 [완료]에서 거부', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch()); // 일반 익스트루전 (메뉴에서는 뺌, 예전 파일·API용)
  await typeValue(page, '0,0');
  await typeValue(page, '4000,3000');
  await typeValue(page, '3000,1000');
  await typeValue(page, '5000,2000');
  await rb(page, 'finish');
  await expect(page.getByTestId('toast')).toContainText('닫힌 루프끼리 닿거나 겹칩니다');
  expect(await count(page)).toBe(0);
});

test('시작-끝-반지름 호: 이어진 선에 접하는 호 가까이 커서를 두면 접선 스냅, 멀면 지나는 점 그대로', async ({ page }) => {
  await page.evaluate(() => (window as any).__openbim.app.enterSketch());
  await rb(page, 'tool-line');
  await typeValue(page, '0,0');
  await typeValue(page, '2000,0');
  await rb(page, 'tool-arc'); // 그리던 체인에서 이어 그림 → 시작점 (2000,0)
  await typeValue(page, '3000,1000'); // 끝점
  // 접하는 1/4 원의 가운데 (2707,293) 근처 — 몇 px 벗어나도 스냅
  const near = await screen(page, 2780, 240);
  await page.mouse.move(near.x - 20, near.y);
  await page.mouse.move(near.x, near.y, { steps: 3 });
  await page.screenshot({ path: 'test-results/arc-tangent.png' });
  await page.mouse.click(near.x, near.y);
  const b1 = await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.chain[1][2]);
  expect(b1).toBeCloseTo(Math.tan(Math.PI / 8), 4); // 90° 호 = 접선
  // 되돌리고 멀리 찍으면 그 점을 지나는 호 (접선 아님)
  await page.keyboard.press('Control+z');
  const far = await screen(page, 3200, -300);
  await page.mouse.move(far.x, far.y, { steps: 3 });
  await page.mouse.click(far.x, far.y);
  const b2 = await page.evaluate(() => (window as any).__openbim.app.sketch.session.state.chain[1][2]);
  expect(Math.abs(b2 - Math.tan(Math.PI / 8))).toBeGreaterThan(0.05);
});

test('3D 모서리선: 접선으로 이어진 면 사이엔 선 없음, 곡면은 윤곽선(보는 방향 따라)', async ({ page }) => {
  const made = await page.evaluate(async () => {
    const o = (window as any).__openbim;
    const levelId = o.store.query().levels()[0].id;
    const circle = { profile: [[1000, 0], [-1000, 0]], arcs: [{ edge: 0, mid: [0, 1000] }, { edge: 1, mid: [0, -1000] }] };
    const D = { profile: [[3000, -1000], [5000, -1000], [5000, 1000], [3000, 1000]], arcs: [{ edge: 1, mid: [6000, 0] }] };
    const a = o.app.run({ command: 'extrusion.create', args: { levelId, ...circle, height: 3000 } });
    // 인플레이스: D자 솔리드 − 네모 보이드 (OCCT)
    const b = o.app.run({
      command: 'inPlace.create',
      args: { levelId, forms: [{ ...D, start: 0, end: 3000 }, { profile: [[3300, -300], [3900, -300], [3900, 300], [3300, 300]], start: 0, end: 3000, void: true }] },
    });
    return [a.result.elementId, b.result.elementId];
  });
  await page.waitForFunction(() => !(window as any).__openbim.app.modelView?.busy, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(500);
  const look = async (theta: number, phi: number) =>
    page.evaluate(
      ([ids, theta, phi]) => {
        const o = (window as any).__openbim;
        const v = o.viewport;
        v.view.theta = theta;
        v.view.phi = phi;
        v.view.target.set(2500, 0, 1500);
        v.view.halfHeight = 4500;
        v.updateCamera();
        const mv = o.app.modelView;
        return (ids as string[]).map((id) => {
          const m = mv.meshes.get(id);
          // 윤곽선 후보 가운데 지금 방향에서 앞면·뒷면이 갈리는 변
          const c = (m.userData.silCands ?? []) as Float32Array;
          const d = v.camera.getWorldDirection(v.view.target.clone());
          let sil = 0;
          for (let i = 0; i < c.length; i += 12) {
            const [s1, s2] = [6, 9].map((k) => c[i + k]! * d.x + c[i + k + 1]! * d.y + c[i + k + 2]! * d.z) as [number, number];
            if (s1 < 0 !== s2 < 0 && Math.max(Math.abs(s1), Math.abs(s2)) > 1e-3) sil++;
          }
          const e = Array.from(m.children[0].geometry.getAttribute('position').array as Float32Array) as number[];
          // 수직 모서리선 (x,y)
          const vs: string[] = [];
          for (let i = 0; i < e.length; i += 6) if (Math.abs(e[i]! - e[i + 3]!) < 1e-3 && Math.abs(e[i + 1]! - e[i + 4]!) < 1e-3 && Math.abs(e[i + 2]! - e[i + 5]!) > 1) vs.push(`${Math.round(e[i]!)},${Math.round(e[i + 1]!)}`);
          return { sil, vs: [...new Set(vs)].sort() };
        });
      },
      [made, theta, phi] as const,
    );
  const iso = await look(-Math.PI / 3, Math.PI / 4);
  await page.screenshot({ path: 'test-results/edges-iso.png' });
  // 원기둥: 수직 모서리선 없음, 윤곽선 두 줄
  expect(iso[0]!.vs).toEqual([]);
  expect(iso[0]!.sil).toBeGreaterThanOrEqual(2);
  // 화면: 윤곽선만 그려 놓고 원기둥 허리를 가로지르면 줄이 양쪽 둘뿐 (면에 반쯤 가려 흐려지는 것과 상관없이 세려고)
  const lines = await page.evaluate(() => {
    const v = (window as any).__openbim.viewport;
    const r = v.renderer;
    const [a, b] = [v.toScreen(0, 0, 1500), v.toScreen(1000 * Math.cos(v.view.theta + Math.PI / 2), 1000 * Math.sin(v.view.theta + Math.PI / 2), 1500)];
    const [half, k] = [Math.abs(b.x - a.x) + 12, r.getPixelRatio()];
    const w = Math.round(half * 2 * k);
    const px = new Uint8Array(w * 4);
    const { batches } = (window as any).__openbim.app.modelView.draw;
    r.render(v.scene, v.camera); // 묶음을 만들어 둔다
    const hide = v.scene.children.filter((c: any) => c.visible && c !== batches[0].faces.parent).concat(batches.flatMap((b: any) => [b.faces, b.edges]).filter((m: any) => m.visible));
    for (const m of hide) m.visible = false;
    r.render(v.scene, v.camera);
    const gl = r.getContext();
    gl.readPixels(Math.round((a.x - half) * k), Math.round(v.canvas.height - a.y * k), w, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (const m of hide) m.visible = true;
    let n = 0;
    for (let i = 1; i < w; i++) if (px[i * 4]! < 235 && px[i * 4 - 4]! >= 235) n++;
    return n;
  });
  expect(lines).toBe(2);
  // D자 − 보이드: 직선·호 접선 자리(5000,±1000)엔 선 없음, 꺾인 모서리(3000,±1000)와 보이드 모서리는 있음
  expect(iso[1]!.vs).not.toContain('5000,-1000');
  expect(iso[1]!.vs).not.toContain('5000,1000');
  expect(iso[1]!.vs).toEqual(expect.arrayContaining(['3000,-1000', '3000,1000', '3300,-300']));
  expect(iso[1]!.sil).toBeGreaterThanOrEqual(1);
  // 위에서 보면 옆면 윤곽선 없음
  const top = await look(-Math.PI / 2, Math.PI / 2 - 1e-4);
  expect(top[0]!.sil).toBe(0);
});

test('스케치 리본: 1280~2240 폭에서 버튼이 하나도 잘리지 않는다', async ({ page }) => {
  const check = async (tab: string) => {
    for (const width of [1280, 1380, 1440, 1441, 1520, 1521, 1580, 1581, 1600, 1720, 1721, 1800, 1801, 1920, 1940, 1941, 2120, 2121, 2240, 2280, 2281, 2599, 2600, 2699, 2700]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => { const b = document.querySelector('.ribbon .bar')!; return b.scrollWidth - b.clientWidth; }), `${tab} ${width}px`).toBeLessThanOrEqual(0);
    }
  };
  await check('홈');
  await rb(page, 'inPlace');
  await check('인플레이스');
  await rb(page, 'ip-solid');
  await check('스케치');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.screenshot({ path: 'test-results/ribbon-1280.png' });
});
