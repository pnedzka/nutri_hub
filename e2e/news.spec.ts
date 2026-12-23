/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { TRADER, startBackend, type Backend, type TestPerson } from './backend';

// News: photos in comments. A comment shows its photos as thumbnails; a click opens them full screen. Anyone with News
// can add photos to a comment (uploaded straight to storage, then sent with the comment as paths).

let backend: Backend;
const READER: TestPerson = { ...TRADER, apps: ['news'] };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const ID = '0b6f4b7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';

const photo = (n: number) => ({ path: `news/comments/${ID}/a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5${n}.jpg`, width: 800, height: 600, url: `http://files.test/comment-${n}.png` });

/** The post with one comment of two photos; what the page sends is kept in `sent`. */
async function post(page: Page) {
  const sent: { upload: unknown[]; interact: Record<string, unknown>[] } = { upload: [], interact: [] };
  const comments = [{ id: 'c-1', author: { id: 'p-2', name: 'Pia Partner', email: 'pia@example.com' }, body: 'Great day!', images: [photo(1), photo(2)], createdAt: '2026-12-01T09:00:00Z', edited: false, canEdit: false, canDelete: false }];
  await page.route('**/api/news/upload', async (route) => {
    const body = route.request().postDataJSON() as { types: string[] };
    sent.upload.push(body);
    await route.fulfill({ json: { uploads: body.types.map((_, i) => ({ path: `news/comments/${ID}/a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c${i}0.jpg`, token: 't' })) } });
  });
  await page.route('**/api/news/post**', async (route) => {
    if (route.request().method() === 'POST') {
      sent.interact.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({
      json: {
        id: 'post-1', title: 'Team breakfast', summary: '', body: 'We had breakfast.', author: null, status: 'published', createdAt: '2026-11-30T08:00:00Z',
        publishedAt: '2026-11-30T08:00:00Z', updatedAt: '2026-11-30T08:00:00Z', cover: null, images: [], likers: [], likedByMe: false, comments, canEdit: false,
      },
    });
  });
  return sent;
}

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await backend.as(READER);
});

test('photos in a comment are thumbnails that open full screen @phone', async ({ page }) => {
  await post(page);
  await page.goto('/news/post-1');
  const thumbs = page.getByRole('button', { name: /^Open photo \d of 2$/ });
  await expect(thumbs).toHaveCount(2);
  await expect(page.getByText('Great day!')).toBeVisible();
  await thumbs.nth(1).click();
  const viewer = page.getByRole('dialog', { name: 'Photos' });
  await expect(viewer.getByRole('img', { name: 'Photo 2 of 2' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
});

test('a comment can be just photos, added and removed before sending', async ({ page }) => {
  const sent = await post(page);
  await page.goto('/news/post-1');
  const form = page.locator('form').filter({ has: page.getByRole('textbox', { name: 'Comment' }) });
  await expect(form.getByRole('button', { name: 'Comment' })).toBeDisabled();
  await form.getByLabel('Choose photos for the comment').setInputFiles([
    { name: 'a.png', mimeType: 'image/png', buffer: PNG },
    { name: 'b.png', mimeType: 'image/png', buffer: PNG },
  ]);
  await expect(form.getByRole('button', { name: /^Open added photo/ })).toHaveCount(2);
  expect(sent.upload).toEqual([{ types: ['image/jpeg', 'image/jpeg'], for: 'comment' }]);
  await form.getByRole('button', { name: 'Remove added photo 1' }).click();
  await expect(form.getByRole('button', { name: /^Open added photo/ })).toHaveCount(1);
  await form.getByRole('button', { name: 'Comment' }).click();
  await expect.poll(() => sent.interact.length).toBe(1);
  expect(sent.interact[0]).toEqual({
    action: 'comment', postId: 'post-1', body: '',
    images: [{ path: `news/comments/${ID}/a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c10.jpg`, width: 1, height: 1 }],
  });
  await expect(form.getByRole('button', { name: /^Open added photo/ })).toHaveCount(0);
});

// Publication at a chosen day and time (23.12.2026): the time is Polish time, whatever the computer's own zone.
test.describe('scheduling a post', () => {
  test.use({ timezoneId: 'America/New_York' });
  const EDITOR: TestPerson = { ...TRADER, role: 'admin', apps: [] };
  const draft = {
    id: 'post-9', title: 'Monday follow-ups', summary: '', body: 'Coming soon.', author: null, status: 'draft', createdAt: '2026-12-23T10:00:00Z', publishedAt: null,
    scheduledAt: null as string | null, updatedAt: '2026-12-23T10:00:00Z', cover: null, images: [], likers: [], likedByMe: false, comments: [], canEdit: true,
  };

  async function newsServer(page: Page) {
    const state = { post: { ...draft }, saved: [] as Record<string, unknown>[] };
    await page.route((url) => url.pathname === '/api/news', (route) => {
      const { searchParams } = new URL(route.request().url());
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        state.saved.push(body);
        state.post = { ...state.post, ...body };
        return route.fulfill({ status: 201, json: { id: 'post-9' } });
      }
      if (searchParams.get('view') === 'authors') return route.fulfill({ json: { authors: [] } });
      return route.fulfill({ json: { posts: [{ ...state.post, likeCount: 0, commentCount: 0, imported: false }], isAdmin: true, authors: [] } });
    });
    await page.route((url) => url.pathname === '/api/news/post', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: state.post });
      const body = route.request().postDataJSON();
      state.saved.push(body);
      state.post = { ...state.post, ...(body.action ? { status: body.status, scheduledAt: null } : body) };
      return route.fulfill({ json: { ok: true } });
    });
    return state;
  }

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-23T18:00:00Z'));
    await backend.as(EDITOR);
  });

  test('a new post is scheduled for a day and time, seen in Manager and can be cancelled @phone', async ({ page }) => {
    const state = await newsServer(page);
    await page.goto('/news/new');
    await page.getByLabel('Title').fill('Monday follow-ups');
    await page.getByRole('textbox', { name: 'Text' }).fill('Coming soon.');
    await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'On a chosen day' }).click();
    await expect(page.getByLabel('Day', { exact: true })).toHaveValue('2026-12-24');
    await page.getByLabel('Day', { exact: true }).fill('2027-01-10');
    await page.getByLabel('Time (Polish time)').fill('10:00');
    if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/news-schedule-${page.viewportSize()!.width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(page.getByText('This post will be published on 10 Jan 2027, 10:00 (Polish time).')).toBeVisible();
    expect(state.saved[0]).toMatchObject({ status: 'draft', scheduledAt: '2027-01-10T09:00:00.000Z' });

    await page.goto('/news/manage');
    const row = page.getByRole('listitem').filter({ hasText: 'Monday follow-ups' });
    await expect(row.getByText('Scheduled', { exact: true })).toBeVisible();
    await expect(row.getByText('10 Jan 2027, 10:00')).toBeVisible();
    if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/news-manager-${page.viewportSize()!.width}.png` });
    await row.getByRole('button', { name: 'Actions for Monday follow-ups' }).click();
    await page.getByRole('menuitem', { name: 'Cancel schedule' }).click();
    await expect(row.getByText('Draft', { exact: true })).toBeVisible();
    expect(state.saved[1]).toEqual({ action: 'set-status', postId: 'post-9', status: 'draft' });
  });

  test('a time that has passed is refused; a scheduled post opens with its time and can go out now', async ({ page }) => {
    const state = await newsServer(page);
    state.post.scheduledAt = '2027-01-10T09:00:00.000Z';
    await page.goto('/news/post-9/edit');
    await expect(page.getByLabel('Day', { exact: true })).toHaveValue('2027-01-10');
    await expect(page.getByLabel('Time (Polish time)')).toHaveValue('10:00');
    await page.getByLabel('Day', { exact: true }).fill('2026-12-23');
    await page.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(page.getByText('The time of publication has already passed.')).toBeVisible();
    expect(state.saved).toHaveLength(0);
    await page.getByRole('button', { name: 'Now', exact: true }).click();
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect.poll(() => state.saved.length).toBe(1);
    expect(state.saved[0]).toMatchObject({ status: 'published', scheduledAt: null });
  });
});
