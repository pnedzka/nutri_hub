/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import type { ApexAskResult, ApexConversationSummary } from '../shared/apexChat.ts';
import { TRADER, startBackend, type Backend } from './backend';

// Your personal Nutri APEX (14.12.2026): the assistant button on every screen suggests questions; a suggestion opens
// the chat with the question ready; the answer shows its sources. The chat's server is stood in for here (the
// portfolio filter itself is in the central database, db/central/apex_chat_api.sql, and api/_lib/apexChat.test.ts).

let backend: Backend;
const CHAT_TRADER = { ...TRADER, apps: ['contracts', 'apex-chat'] };

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

/** The chat's API as the server answers it; returns the questions it was asked. */
async function chatServer(page: Page) {
  const asked: Record<string, unknown>[] = [];
  const conversations: ApexConversationSummary[] = [];
  await page.route((url) => url.pathname === '/api/people' && url.searchParams.get('resource') === 'apex', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      return route.fulfill({ json: { conversations, usage: { spentToday: 0.01, limit: 0.5 }, isAdmin: false } });
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    if (body.action !== 'ask') return route.fulfill({ json: { ok: true } });
    asked.push(body);
    const conversation = { id: '00000000-0000-4000-8000-000000000001', title: String(body.question), updatedAt: new Date().toISOString() };
    if (!conversations.length) conversations.push(conversation);
    const result: ApexAskResult = {
      conversation,
      question: { id: `q${asked.length}`, role: 'user', text: String(body.question), sources: [], rating: 0, createdAt: new Date().toISOString() },
      answer: {
        id: `00000000-0000-4000-8000-00000000010${asked.length}`,
        role: 'assistant',
        text: 'Two clients have not bought for over 90 days:\n- **Acme Foods** (last 01.08.2026)\n- Beta Nutrition',
        sources: [{ label: 'My clients', detail: null }],
        rating: 0,
        createdAt: new Date().toISOString(),
      },
      usage: { spentToday: 0.02, limit: 0.5 },
    };
    return route.fulfill({ json: result });
  });
  return asked;
}

test('a suggestion opens the chat with the question ready; the answer shows its sources', async ({ page }) => {
  const asked = await chatServer(page);
  await backend.as(CHAT_TRADER);
  await page.goto('/contracts');
  await page.getByRole('button', { name: /Ask APEX/ }).click();
  const menu = page.getByRole('menu', { name: 'Ask APEX about this screen' });
  await expect(menu.getByRole('menuitem')).toHaveCount(4);
  await menu.getByRole('menuitem', { name: 'Which of my clients have not bought anything for more than 90 days?' }).click();

  const chat = page.getByRole('dialog', { name: 'Your personal Nutri APEX' });
  const box = chat.getByLabel('Your question');
  await expect(box).toHaveValue('Which of my clients have not bought anything for more than 90 days?');
  await box.fill('Which of my clients have not bought for more than 120 days?');
  await box.press('Enter');
  await expect(chat.getByText('Acme Foods')).toBeVisible();
  await expect(chat.getByLabel('Sources')).toHaveText('My clients');
  expect(asked).toEqual([{ action: 'ask', question: 'Which of my clients have not bought for more than 120 days?' }]);

  // A follow-up goes to the same conversation.
  await box.fill('And which of them bought whey?');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.getByText('Beta Nutrition')).toHaveCount(2);
  expect(asked[1]).toMatchObject({ conversationId: '00000000-0000-4000-8000-000000000001' });

  await chat.getByRole('button', { name: 'Good answer' }).first().click();
  await expect(chat.getByRole('button', { name: 'Good answer' }).first()).toHaveAttribute('aria-pressed', 'true');
  await chat.getByRole('button', { name: 'Close the chat' }).click();
  await expect(chat).toBeHidden();

  // The full page lists the conversation.
  await page.goto('/apex');
  await expect(page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'Which of my clients have not bought for more than 120 days?', exact: true })).toBeVisible();
});

test('the button can be hidden for the rest of the day; people without the chat do not see it', async ({ page }) => {
  await chatServer(page);
  await backend.as(TRADER);
  await page.goto('/contracts');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Ask APEX/ })).toHaveCount(0);

  await backend.as(CHAT_TRADER);
  await page.goto('/');
  await page.getByRole('button', { name: /Ask APEX/ }).click();
  await page.getByRole('button', { name: 'Hide for today' }).click();
  await expect(page.getByRole('button', { name: /Ask APEX/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Ask APEX/ })).toHaveCount(0);
});

test('@phone on a phone the chat opens full screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await chatServer(page);
  await backend.as(CHAT_TRADER);
  await page.goto('/');
  await page.getByRole('button', { name: /Ask APEX/ }).click();
  await page.getByRole('menuitem', { name: 'Ask your own question…' }).click();
  const chat = page.getByRole('dialog', { name: 'Your personal Nutri APEX' });
  const size = await chat.boundingBox();
  const viewport = page.viewportSize()!;
  expect(Math.round(size!.width)).toBe(viewport.width);
  await expect(chat.getByLabel('Your question')).toBeFocused();
});
