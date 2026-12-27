import { expect, test } from '@playwright/test';

test('지식 노트를 열고 찾고 닫는다', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('knowledge-button').click();
  await expect(page.locator('.kn-card').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/knowledge.png' });
  await page.getByTestId('kn-cat-railing').click();
  await expect(page.locator('.kn-card')).toHaveCount(2);
  await expect(page.getByTestId('kn-rail-housing').locator('a')).toHaveAttribute('href', /law\.go\.kr/);
  await page.getByTestId('kn-cat-all').click();
  // 창 안에 쓴 글자가 뒤의 단축키(WA = 벽)로 먹지 않는다
  await page.getByTestId('kn-search').pressSequentially('wa');
  await expect(page.getByTestId('kn-count')).toHaveText('0개');
  await page.getByTestId('kn-search').fill('창틀 열');
  await expect(page.getByTestId('kn-window-place')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('knowledge-dialog')).toHaveCount(0);
  await expect(page.getByTestId('rb-wall')).not.toHaveClass(/on/);
});
