import type { Page } from '@playwright/test';
import { test, expect, SESSION_A, SESSION_B } from './fixture';

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

async function openFiles(page: Page) {
  await page.goto(`/c/${SESSION_A}`);
  await page.getByRole('button', { name: 'Session options' }).click();
  await page.getByRole('menuitem', { name: 'Files & outputs' }).click();
  return page.getByRole('dialog', { name: 'Files', exact: true });
}

test('file selection clears stale text and displays a failed preview instead of the previous file', async ({ page }) => {
  const delayed = deferred();
  const previewStarted = deferred();
  await page.route('**/api/native/files/sessions/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/artifacts')) return route.fulfill({ json: { items: ['alpha.txt', 'beta.txt'].map(name => ({ name, path: `artifacts/${name}`, absolutePath: `/tmp/${name}`, bytes: 20, mtime: Date.now(), mime: 'text/plain', kind: 'text', previewUrl: `/preview/${name}` })) } });
    if (url.pathname.endsWith('/artifact-preview')) {
      if (url.searchParams.get('path')?.endsWith('beta.txt')) {
        previewStarted.release(); await delayed.promise;
        return route.fulfill({ status: 503, json: { detail: 'Preview temporarily unavailable' } });
      }
      return route.fulfill({ json: { content: 'ALPHA CONTENT MUST NOT LEAK' } });
    }
    return route.fallback();
  });
  const files = await openFiles(page);
  await files.getByRole('button', { name: /alpha\.txt/ }).click();
  await expect(files.locator('pre')).toHaveText('ALPHA CONTENT MUST NOT LEAK');
  await files.getByRole('button', { name: /beta\.txt/ }).click();
  await previewStarted.promise;
  await expect(files).not.toContainText('ALPHA CONTENT MUST NOT LEAK');
  await expect(files.getByText('Loading preview…', { exact: true })).toBeVisible();
  delayed.release();
  // 서버 detail 은 그대로 보이지 않는다 — errors.ts 의 안전한 상태별 문구로 바뀐다.
  await expect(files).toContainText('The service is unavailable. Please try again shortly.');
  await expect(files).not.toContainText('ALPHA CONTENT MUST NOT LEAK');
});

test('context navigation clears the previous folder and keeps quoted references on one line', async ({ page, mockAside }) => {
  const folderDelay = deferred(); const folderStarted = deferred();
  mockAside.tabs = [{ targetId: 'quoted-tab', title: 'Title "quoted"]\nnext', url: 'https://example.com/path(a)?q=test', active: true, loaded: true, lastAccessed: Date.now() }];
  await page.route('**/api/native/files/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/roots')) return route.fulfill({ json: { items: [{ id: 'project', name: 'Project root', path: '/project' }] } });
    if (url.pathname.endsWith('/browse')) {
      if (url.searchParams.get('path') === 'nested') {
        folderStarted.release(); await folderDelay.promise;
        return route.fulfill({ json: { items: [{ name: 'inner.txt', path: 'nested/inner.txt', absolutePath: '/project/nested/inner.txt', kind: 'file', bytes: 1 }] } });
      }
      return route.fulfill({ json: { items: [{ name: 'nested', path: 'nested', absolutePath: '/project/nested', kind: 'folder' }, { name: 'old.txt', path: 'old.txt', absolutePath: '/project/old.txt', kind: 'file' }] } });
    }
    return route.fallback();
  });
  await page.goto(`/c/${SESSION_A}`);
  await page.getByRole('button', { name: 'Add to message', exact: true }).click();
  let picker = page.getByRole('dialog', { name: 'Add to message' });
  await picker.getByRole('button', { name: /Project root/ }).click();
  await expect(picker.getByRole('button', { name: /old\.txt/ })).toBeVisible();
  await picker.getByRole('button', { name: /^nested/ }).click();
  await folderStarted.promise;
  await expect(picker.getByRole('button', { name: /old\.txt/ })).toHaveCount(0);
  folderDelay.release();
  await expect(picker.getByRole('button', { name: /inner\.txt/ })).toBeVisible();
  await picker.getByRole('button', { name: 'Back', exact: true }).click();
  await picker.getByRole('button', { name: 'Back', exact: true }).click();
  await picker.getByRole('button', { name: /Title/ }).click();
  const draft = await page.getByRole('textbox', { name: 'Message', exact: true }).inputValue();
  expect(draft.trim()).toBe('[@tab "Title \\"quoted\\"\\]\\nnext"](https://example.com/path%28a%29?q=test)');
  expect(draft.trim()).not.toContain('\n');
});

test('a failed approval response never restores the old suspension into a different session', async ({ page, mockAside }) => {
  mockAside.workspace = { status: 'suspended', summary: 'Pending approval', agents: [], todos: [], outputs: [], suspension: { kind: 'permission-approval', toolCallId: 'old-approval', title: 'Old approval needed', request: { message: 'Allow this operation?' } } };
  const release = mockAside.holdNextRequest('POST', `/api/native/sessions/${SESSION_A}/command`, 503);
  await page.goto(`/c/${SESSION_A}`);
  await page.getByRole('button', { name: /Old approval needed/ }).click();
  await page.getByRole('dialog', { name: 'Old approval needed' }).getByRole('button', { name: 'Allow', exact: true }).click();
  await expect.poll(() => mockAside.calls.some(call => call.method === 'POST' && call.path.endsWith('/command'))).toBe(true);
  mockAside.workspace = { status: 'idle', summary: 'Different session state', agents: [], todos: [], outputs: [] };
  const open = page.getByRole('button', { name: 'Open conversations' });
  if (await open.isVisible()) await open.click();
  await page.getByRole('complementary', { name: 'Conversations' }).locator(`button[data-session-id="${SESSION_B}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/c/${SESSION_B}$`));
  await expect.poll(() => mockAside.calls.some(call => call.path.includes(`/api/native/sessions/${SESSION_B}?brief=true`))).toBe(true);
  release();
  await expect(page.getByRole('button', { name: /Old approval needed/ })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Could not send the response' })).toHaveCount(0);
});

test('workspace pauses hidden polling and does not overlap a slow refresh', async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  const slowRefresh = deferred();
  await page.route('**/api/native/workspace', async route => {
    requests += 1;
    if (requests === 2) await slowRefresh.promise;
    return route.fulfill({ json: { available: true, capabilities: { preferences: true }, sections: { preferences: { followUpBehavior: 'queue' } } } });
  });
  await page.goto('/workspace');
  await expect(page.getByRole('dialog', { name: 'Workspace & preferences' })).toBeVisible();
  await expect.poll(() => requests).toBe(1);
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }));
  await page.clock.fastForward(31_000);
  expect(requests).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => requests).toBe(2);
  await page.clock.fastForward(45_000);
  expect(requests).toBe(2);
  slowRefresh.release();
});
