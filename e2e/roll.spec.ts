import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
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

/** The demo's undated position becomes the January contract. */
async function dateThePosition(page: Page) {
  const months = page.getByRole('region', { name: '合約月份管理' });
  await months.getByLabel('TMF 到期日').fill('2027-01-20');
  await months.getByRole('button', { name: '更正' }).click();
  await expect(months.getByRole('button', { name: '更正' })).toHaveCount(0);
}

async function expectAccessible(page: Page) {
  // Dialogs and accordions fade in; colours are only final afterwards.
  await page.waitForTimeout(600);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0].target.join(' ')}`)).toEqual([]);
}

test('writes the order details with a limit from the yearly threshold', async ({ page }) => {
  await dateThePosition(page);
  const todos = page.getByRole('region', { name: '轉倉待辦' });
  await todos.getByRole('button', { name: '下單明細' }).click();
  const text = page.getByLabel('下單明細內容');
  await expect(text).toContainText('2027-01（TMFA7）平倉，參考買價 38,937');
  await expect(text).toContainText('2027-02（TMFB7）開倉，參考賣價 39,098');
  await expect(text).toContainText('尚未設定年化成本門檻');
  await expectAccessible(page);
  await page.keyboard.press('Escape');

  const card = page.getByRole('region', { name: '近遠月價差', exact: true });
  await card.getByText('轉倉提醒條件').first().click();
  await card.getByLabel('微型臺指期貨 年化成本門檻').fill('6');
  await card.getByRole('button', { name: '儲存提醒條件' }).click();
  await todos.getByRole('button', { name: '下單明細' }).click();
  await expect(text).toContainText('最多 179 點（年化成本 6% 以內），目前符合');

  // Two days on, the same prices are too old to act on.
  await page.keyboard.press('Escape');
  await page.clock.setFixedTime(new Date(NOW.getTime() + 2 * 86_400_000));
  await todos.getByRole('button', { name: '下單明細' }).click();
  await expect(text).toContainText('報價已過期');
  await expect(text).not.toContainText('38,937');
});

test('imports a roll without months, asks for them, and records it on confirmation', async ({
  page,
}) => {
  await dateThePosition(page);
  await open(page, '/accounts');
  await page.getByRole('tab', { name: '交易' }).click();
  await page.getByRole('button', { name: '匯入券商對帳單' }).click();
  const dialog = page.getByRole('dialog', { name: '匯入券商對帳單' });
  await dialog.getByLabel(/帳戶/).first().selectOption('demo_fut');
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'roll.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      '成交日期,商品代碼,買賣別,口數,成交價,手續費,期交稅\n' +
        '2027/01/14,TMF,賣出,1,38937,15,8\n' +
        '2027/01/14,TMF,買進,1,39098,15,8\n',
    ),
  });
  await dialog.getByRole('button', { name: '下一步' }).click();
  await dialog.getByRole('button', { name: '下一步' }).click();

  await expect(dialog.getByRole('heading', { name: '選擇合約月份' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '下一步' })).toBeDisabled();
  await dialog.getByLabel('第 1 列的合約月份').selectOption({ label: '2027-01（TMF）' });
  // The other side of a roll is another month, so it is not offered this one.
  await expect(dialog.getByRole('button', { name: /也用這個月份/ })).toHaveCount(0);
  await dialog.getByLabel('第 2 列的合約月份').selectOption({ label: '2027-02（新增這個月份）' });
  await expect(dialog.getByText('都選好了')).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: '下一步' }).click();
  await dialog.getByRole('button', { name: /確認匯入 2 筆/ }).click();

  // The import only suggests; the roll is recorded when the user agrees.
  await expect(dialog.getByText('這些交易是轉倉嗎？')).toBeVisible();
  await expect(dialog.getByText('TMF → TMF-202702')).toBeVisible();
  await dialog.getByRole('button', { name: '是轉倉', exact: true }).click();
  await expect(dialog.getByText('這些交易是轉倉嗎？')).toBeHidden();
  await dialog.getByRole('button', { name: '完成' }).click();

  await open(page, '/futures');
  const costs = page.getByRole('region', { name: '轉倉成本', exact: true });
  const row = costs.getByRole('region', { name: '各年度轉倉成本' }).locator('tbody tr');
  await expect(row).toContainText('微型臺指期貨');
  await expect(row).toContainText('1,610');
  await costs.getByText('每次轉倉（1）').click();
  await expectAccessible(page);

  // Taking the mark off brings the question back; saying no keeps it away.
  await costs.getByRole('button', { name: /的轉倉標記/ }).click();
  const question = page.getByRole('region', { name: '這些交易是轉倉嗎？' });
  await question.getByRole('button', { name: '不是轉倉' }).click();
  await expect(question).toHaveCount(0);
  await costs.getByRole('button', { name: '重新檢視' }).click();
  await expect(question).toBeVisible();
});

test('takes a dated position from to-do to a planned roll', async ({ page }) => {
  const todos = page.getByRole('region', { name: '轉倉待辦' });
  await expect(todos).toContainText('沒有月份');
  await dateThePosition(page);

  await expect(todos).toContainText('剩 4 個交易日');
  await expect(todos).toContainText('轉倉要付 161 點');
  await todos.getByRole('button', { name: '建立 2027-02 並試算' }).click();
  const planner = page.locator('#roll-planner');
  await expect(planner).toContainText('平倉 38,937、開倉 39,098');
  await expect(todos.getByRole('button', { name: '試算轉倉' })).toBeVisible();
});
