import type { Page } from '@playwright/test';
import { expect, loadDemo, open, test } from './fixtures';

// Rolling futures: contract months, near/far spreads, reminders and the plan.

// A fixed day keeps the listed months and days to expiry the same forever.
const NOW = new Date('2027-01-14T10:00:00+08:00');

async function servePrices(page: Page) {
  const quote = (symbol: string, bid: number, ask: number, last: number) => ({
    source: 'taifex',
    symbol,
    price: last,
    currency: 'TWD',
    asOf: NOW.toISOString(),
    status: 'delayed',
    book: { bid, ask, last, session: 'day', at: NOW.toISOString() },
  });
  await page.route('**/quotes.json*', (route) =>
    route.fulfill({
      json: {
        generatedAt: NOW.toISOString(),
        quotes: [
          quote('TMFA7-F', 38_937, 38_947, 38_941),
          quote('TMFB7-F', 39_081, 39_098, 39_084),
        ],
      },
    }),
  );
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await servePrices(page);
  await loadDemo(page);
  await open(page, '/futures');
});

test('shows what rolling costs at tradable prices', async ({ page }) => {
  const card = page.getByRole('region', { name: '近遠月價差', exact: true });
  const row = card.getByRole('row').filter({ hasText: '微型臺指期貨' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('161 點');
  await expect(row).toContainText('5.4%');
  await expect(row).toContainText('143');
  await card.getByRole('switch', { name: '顯示所有月份' }).click();
  await expect(row).toHaveCount(5);
});

test('creates a contract month with its expiry filled in', async ({ page }) => {
  const card = page.getByRole('region', { name: '合約月份管理' });
  await card.getByRole('combobox').first().selectOption('fut_SRF|2027-02');
  await card.getByRole('button', { name: '建立', exact: true }).click();
  await card.getByText(/^其他系列/).click();
  await expect(card.getByLabel('SRF-202702 到期日')).toHaveValue('2027-02-17');
});

test('saves reminder conditions and rejects impossible ones', async ({ page }) => {
  const card = page.getByRole('region', { name: '近遠月價差', exact: true });
  await card.getByText('轉倉提醒條件').first().click();
  await card.getByLabel('微型臺指期貨 警示天數').fill('9');
  await card.getByRole('button', { name: '儲存提醒條件' }).click();
  await expect(card.getByRole('alert')).toContainText('警示天數不能比提醒天數多');
  await card.getByLabel('微型臺指期貨 警示天數').fill('2');
  await card.getByLabel('微型臺指期貨 年化成本門檻').fill('6');
  await card.getByRole('button', { name: '儲存提醒條件' }).click();
  await expect(page.getByText('已套用轉倉提醒條件。')).toBeVisible();
});

test('takes a dated position from to-do to a planned roll', async ({ page }) => {
  const todos = page.getByRole('region', { name: '轉倉待辦' });
  await expect(todos).toContainText('沒有月份');
  const months = page.getByRole('region', { name: '合約月份管理' });
  await months.getByLabel('TMF 到期日').fill('2027-01-20');
  await months.getByRole('button', { name: '更正' }).click();
  await expect(months.getByRole('button', { name: '更正' })).toHaveCount(0);

  await expect(todos).toContainText('剩 4 個交易日');
  await expect(todos).toContainText('轉倉要付 161 點');
  await todos.getByRole('button', { name: '建立 2027-02 並試算' }).click();
  const planner = page.locator('#roll-planner');
  await expect(planner).toContainText('平倉 38,937、開倉 39,098');
  await expect(todos.getByRole('button', { name: '試算轉倉' })).toBeVisible();
});
