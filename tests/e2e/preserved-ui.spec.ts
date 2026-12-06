import { test, expect, SESSION_A } from './fixture';
import { FONT_STORAGE_KEY, THEME_STORAGE_KEY } from '../../web/src/theme';

const FONT_CATALOG = [
  { id: 'wanted-sans', label: 'Wanted Sans', kind: 'sans', webfont: true, stack: '"Wanted Sans Variable", sans-serif' },
  { id: 'system-serif', label: 'System Serif', kind: 'serif', webfont: false, stack: 'ui-serif, Georgia, serif' },
];

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.route('**/theme.css', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/font/list', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ fonts: FONT_CATALOG }) }));
});

async function openSettings(page: import('@playwright/test').Page) {
  const drawer = page.getByRole('button', { name: 'Open conversations' });
  if (await drawer.isVisible()) await drawer.click();
  await page.getByRole('complementary', { name: 'Conversations' }).getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings).toBeVisible();
  return settings;
}

test('desktop mouse drag selects response text without opening a message menu', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Native mouse selection is a desktop interaction.');
  await page.goto(`/c/${SESSION_A}`);
  const response = page.getByRole('article', { name: 'Response' }).first();
  await expect(response).toContainText('Hello from the assistant.');
  const paragraph = response.locator('.markdown p').first();
  await expect(paragraph).toHaveCSS('user-select', 'text');
  const points = await paragraph.evaluate(element => {
    const text = element.firstChild;
    if (!(text instanceof Text) || !text.textContent) throw new Error('The response needs a rendered text node.');
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, text.textContent.length);
    const rect = range.getBoundingClientRect();
    return { start: { x: rect.left + 1, y: rect.top + rect.height / 2 }, end: { x: rect.right - 1, y: rect.top + rect.height / 2 } };
  });
  await page.mouse.move(points.start.x, points.start.y);
  await page.mouse.down();
  await page.mouse.move(points.end.x, points.end.y, { steps: 12 });
  // Hold longer than the old long-press timer to catch mouse-only regressions.
  await page.waitForTimeout(550);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toMatch(/Hello from the assistant/);
  await expect(page.getByRole('menu', { name: 'Message options' })).not.toBeVisible();
  // Normal right-click still exposes all message actions after native selection.
  await paragraph.click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Message options' })).toBeVisible();
});

test('all four themes and response font persist through settings and reload', async ({ page }) => {
  await page.goto(`/c/${SESSION_A}`);
  await expect(page.getByRole('article', { name: 'Response' })).toContainText('Hello from the assistant.');
  let settings = await openSettings(page);
  await expect(settings.getByRole('radio')).toHaveCount(4);
  await expect(settings.getByRole('radio', { name: 'System', exact: true })).toHaveAttribute('aria-checked', 'true');
  await settings.getByRole('radio', { name: 'Linear dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'linear');
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), THEME_STORAGE_KEY)).toBe('linear');
  await settings.getByLabel('Response font').selectOption('system-serif');
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), FONT_STORAGE_KEY)).toBe('system-serif');
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--font-body'))).toBe('ui-serif, Georgia, serif');
  await settings.getByLabel('Text size').selectOption('125');
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--text-size'))).toBe('125%');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'linear');
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--font-body'))).toBe('ui-serif, Georgia, serif');
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--text-size'))).toBe('125%');
  settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('radio', { name: 'Linear dark', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(settings.getByLabel('Response font')).toHaveValue('system-serif');
  await settings.getByRole('radio', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await settings.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('system theme follows OS changes while an explicit preset stays selected', async ({ page }) => {
  await page.goto(`/c/${SESSION_A}`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const settings = await openSettings(page);
  await expect(settings.getByRole('radio', { name: 'System', exact: true })).toHaveAttribute('aria-checked', 'true');
  await settings.getByRole('radio', { name: 'Linear dark', exact: true }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'linear');
  await settings.getByRole('radio', { name: 'System', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), THEME_STORAGE_KEY)).toBe('auto');
});

test('shared shell retains solid surfaces, original spacing, and sheet styling', async ({ page }, testInfo) => {
  await page.goto(`/c/${SESSION_A}`);
  await expect(page.getByRole('article', { name: 'Response' })).toContainText('Hello from the assistant.');
  const header = page.locator('#header');
  await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(header).toHaveCSS('background-image', 'none');
  await expect(header).toHaveCSS('backdrop-filter', 'none');
  await expect(header).toContainText('Alpha conversation');
  await expect(header).not.toContainText('Aside ·');
  const composer = page.locator('#composer form');
  await expect(composer).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(composer).toHaveCSS('border-radius', '14px');
  await expect(composer).toHaveCSS('border-top-width', '0px');
  const paragraph = page.getByRole('article', { name: 'Response' }).locator('.markdown p').first();
  await expect(paragraph).toHaveCSS('line-height', '24.75px');
  const settings = await openSettings(page);
  await expect(settings).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(settings).toHaveCSS('border-top-left-radius', '16px');
  await expect(settings).toHaveCSS('border-top-right-radius', '16px');
  if (testInfo.project.name === 'mobile-webkit') {
    await expect(settings).toHaveCSS('border-bottom-left-radius', '0px');
    const box = await settings.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect(Math.abs(box!.y + box!.height - viewport!.height)).toBeLessThanOrEqual(2);
  }
});


test('nested Base UI dialogs trap focus and Escape closes only the top dialog', async ({ page }) => {
  await page.route('**/api/native/workspace**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/native/workspace') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ available: true, capabilities: { projects: true }, sections: { projects: [] } }) });
    if (path === '/api/native/workspace/projects') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    return route.fallback();
  });
  await page.goto(`/c/${SESSION_A}`);
  const settings = await openSettings(page);
  await settings.getByRole('button', { name: 'Workspace & preferences', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Workspace & preferences', exact: true });
  await expect(workspace).toBeVisible();
  await workspace.getByRole('button', { name: /^Projects/ }).click();
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  const trigger = projects.getByRole('button', { name: 'New project', exact: true });
  await trigger.click();
  const editor = page.getByRole('dialog', { name: 'New project', exact: true });
  await expect(editor).toBeVisible();
  await editor.getByLabel('Name', { exact: true }).focus();
  for (let count = 0; count < 8; count += 1) {
    await page.keyboard.press(count % 2 ? 'Shift+Tab' : 'Tab');
    await expect.poll(() => editor.evaluate(element => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(editor).not.toBeVisible();
  await expect(projects).toBeVisible();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(projects).not.toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
});

test('mobile sheet header swipe dismisses the Base UI dialog without changing the chat', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-webkit', 'Header swipe is a mobile sheet interaction.');
  await page.goto(`/c/${SESSION_A}`);
  const settings = await openSettings(page);
  const header = settings.locator('[data-app-dialog-header]');
  const box = await header.boundingBox();
  if (!box) throw new Error('The dialog header must be rendered.');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await header.evaluate((element, point) => {
    const start = new Touch({ identifier: 1, target: element, clientX: point.x, clientY: point.y });
    const finish = new Touch({ identifier: 1, target: element, clientX: point.x, clientY: point.y + 130 });
    element.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [start], changedTouches: [start] }));
    element.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [finish], changedTouches: [finish] }));
    element.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [finish] }));
  }, { x, y });
  await expect(settings).not.toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/c/${SESSION_A}$`));
  await expect(page.getByRole('article', { name: 'Response' })).toContainText('Hello from the assistant.');
});


test('desktop sidebar toggle preserves the conversation and draft', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop sidebar only.');
  await page.goto(`/c/${SESSION_A}`);
  const sidebar = page.getByRole('complementary', { name: 'Conversations' });
  await expect(sidebar).toBeVisible();
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill('Keep my draft');
  await expect(page.getByRole('button', { name: 'Open conversations' })).toBeHidden();
  await page.getByRole('button', { name: 'Hide conversations', exact: true }).click();
  await expect(sidebar).toBeHidden();
  await expect(page.getByRole('button', { name: 'Show conversations', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(composer).toHaveValue('Keep my draft');
  await expect(page.getByRole('article', { name: 'Response' })).toContainText('Hello from the assistant.');
  await page.getByRole('button', { name: 'Show conversations', exact: true }).click();
  await expect(sidebar).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide conversations', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(composer).toHaveValue('Keep my draft');
  await expect(page).toHaveURL(new RegExp(`/c/${SESSION_A}$`));
});
