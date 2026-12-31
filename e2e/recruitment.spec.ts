/// <reference lib="dom" />
import { strToU8, zipSync } from 'fflate';
import { expect, test, type Page } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend, type TestPerson } from './backend';

// Recruitment (12.12.2026): candidates from join@ with the CV and an AI summary, statuses, ratings, notes, positions
// and deletion on request (GDPR). The API is the in-memory fake of e2e/recruitmentBackend.ts; the people are made up.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const RECRUITER: TestPerson = { email: 'rita.recruiter@example.com', name: 'Rita Recruiter', role: 'user', apps: ['recruitment'] };
const section = (page: Page, title: string | RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: typeof title === 'string' }) });

test('an administrator works through an application from join@', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment');
  await expect(page.getByRole('heading', { name: 'Recruitment' })).toBeVisible();
  const row = page.locator('a[href="/recruitment/00000000-0000-4000-8000-00000000c001"]');
  await expect(row).toContainText('Three years in B2B sales of food ingredients.');
  await expect(row).toContainText('Junior Trader');
  await row.click();

  await expect(section(page, 'Summary (AI)')).toContainText('English C1, German B2');
  await expect(section(page, 'Data protection (GDPR)')).toContainText('The data is kept while the recruitment goes on.');

  await page.getByLabel('Status', { exact: true }).selectOption('interview');
  await expect(section(page, 'Candidate').locator('span', { hasText: /^Interview$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Yes', exact: true }).click();
  // The last one in the list: the card stays.
  await expect(page.getByRole('button', { name: 'Yes', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(section(page, 'History')).toContainText('Rated: Yes');

  await page.getByLabel('New note').fill('Strong first interview.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(section(page, /^Notes/)).toContainText('Strong first interview.');

  // Opening the CV is noted in the history (who had access).
  const popup = page.waitForEvent('popup');
  await section(page, /^Files/).getByRole('button', { name: 'Open' }).click();
  await (await popup).close();
  await expect(section(page, 'History')).toContainText('Opened CV_Jan_Testowy.pdf');

  // Rejected: the time to keep the data starts (6 months).
  await page.getByLabel('Status', { exact: true }).selectOption('rejected');
  await expect(section(page, 'Data protection (GDPR)')).toContainText(/The data is deleted on .* \(in 1\d\d days\)/);
  await page.getByLabel(/Consent to future recruitments/).click();
  await expect(page.getByLabel(/Consent to future recruitments/)).toBeChecked();
  await expect(section(page, 'Data protection (GDPR)')).toContainText(/\(in 3\d\d days\)/);
});

test('the CV shows at once on the card, page by page; the other files are one click away @phone', async ({ page }) => {
  const c = backend.recruitment.candidates[0];
  c.files.push({ id: '00000000-0000-4000-8000-00000000d009', name: 'List motywacyjny.rtf', mime: 'application/rtf', size: 9000, createdAt: '2026-12-12T08:30:00Z' });
  await backend.as(BOARD);
  await page.goto(`/recruitment/${c.id}`);
  const cv = page.getByRole('region', { name: 'Preview of CV_Jan_Testowy.pdf' });
  await expect(cv.getByRole('img', { name: 'CV_Jan_Testowy.pdf, page 1 of 2' })).toBeVisible();
  await expect(cv.getByRole('img', { name: 'CV_Jan_Testowy.pdf, page 2 of 2' })).toBeAttached();
  // Something is really drawn: not every pixel of the page is white.
  await expect.poll(() => cv.locator('canvas').first().evaluate((el: HTMLCanvasElement) => el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data.some((v) => v < 100))).toBe(true);
  // The preview counts as looking at the CV: noted once a day.
  await page.reload();
  await expect(cv.locator('canvas')).toHaveCount(2);
  await page.reload();
  await expect(section(page, 'History').getByText('Viewed CV_Jan_Testowy.pdf')).toHaveCount(1);

  await page.getByRole('button', { name: 'List motywacyjny.rtf' }).click();
  await expect(page.getByText('This type of file has no preview.')).toBeVisible();
});

test('a CV that cannot be read says so and can still be opened', async ({ page }) => {
  await page.route('http://files.test/recruitment/**', (route) => route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'access-control-allow-origin': '*' }, body: 'broken' }));
  await backend.as(BOARD);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  await expect(section(page, 'CV').getByRole('alert')).toContainText('The preview could not be shown.');
  await expect(section(page, 'CV').getByRole('button', { name: 'Open in a new tab' })).toBeVisible();
});

test('arrows walk through the candidates of the list, with its filters and order @phone', async ({ page }) => {
  const [jan, second] = backend.recruitment.candidates;
  Object.assign(second, { fullName: 'Bea Druga', phone: null });
  backend.recruitment.candidates.push(
    { ...jan, id: '00000000-0000-4000-8000-00000000c003', fullName: 'Cezary Trzeci', phone: null, events: [], receivedAt: '2026-12-13T10:00:00Z' },
    { ...jan, id: '00000000-0000-4000-8000-00000000c004', fullName: 'Dana Inna', phone: null, events: [], status: 'screening', receivedAt: '2026-12-14T10:00:00Z' },
  );
  await backend.as(BOARD);
  await page.goto('/recruitment?status=new&sort=name');
  const heading = page.getByRole('heading', { level: 1 });
  const bar = page.getByRole('navigation', { name: 'Candidates in the list' });
  await page.getByRole('link', { name: /Bea Druga/ }).click();
  await expect(heading).toHaveText('Bea Druga');
  await expect(bar).toContainText('1 of 3');
  await expect(bar.getByRole('button', { name: 'Previous candidate' })).toBeDisabled();

  // A new status does not take the card out of the walk.
  await page.getByLabel('Status', { exact: true }).selectOption('screening');
  await bar.getByRole('button', { name: 'Next candidate' }).click();
  await expect(heading).toHaveText('Cezary Trzeci');
  await page.getByRole('button', { name: 'No', exact: true }).click();
  // The rating opens the next candidate; taking it off, or rating while a note is being written, does not.
  await expect(heading).toHaveText('Jan Testowy');
  await expect(page.getByText('Cezary Trzeci: No, moved to Rejected')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(heading).toHaveText('Cezary Trzeci');
  const no = page.getByRole('button', { name: 'No', exact: true });
  await expect(no).toHaveAttribute('aria-pressed', 'true');
  // The No made the card Rejected; taking it off brings New back.
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('rejected');
  await no.click();
  await expect(no).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('new');
  await page.getByLabel('New note').fill('Call on Monday');
  await no.click();
  await expect(no).toHaveAttribute('aria-pressed', 'true');
  await expect(heading).toHaveText('Cezary Trzeci');
  await page.getByLabel('New note').fill('');
  await bar.getByRole('button', { name: 'Next candidate' }).click();
  await expect(heading).toHaveText('Jan Testowy');
  await expect(page.getByRole('button', { name: 'No', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(bar.getByRole('button', { name: 'Next candidate' })).toBeDisabled();

  // While a note is being written the keys do not leave the card.
  await page.getByLabel('New note').fill('Call on Monday');
  await page.getByLabel('New note').blur();
  await page.keyboard.press('ArrowLeft');
  await expect(heading).toHaveText('Jan Testowy');
  await page.getByLabel('New note').fill('');

  // After a reload the walk goes on; Back returns to the very list.
  await page.reload();
  await expect(bar).toContainText('3 of 3');
  await page.goBack();
  await expect(page).toHaveURL(/\/recruitment\?status=new&sort=name$/);
  // Rejected by the rating, so no longer in the list of New.
  await expect(page.locator('a[href$="c003"]')).toHaveCount(0);
  await page.getByLabel('Status', { exact: true }).selectOption('rejected');
  await expect(page.locator('a[href$="c003"]').getByRole('img', { name: 'Rating: No' })).toBeVisible();
});

test('a card opened from a link walks through all candidates, the newest first', async ({ page }) => {
  Object.assign(backend.recruitment.candidates[1], { fullName: 'Bea Druga', phone: null });
  await backend.as(BOARD);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  const bar = page.getByRole('navigation', { name: 'Candidates in the list' });
  await expect(bar).toContainText('2 of 2');
  await bar.getByRole('button', { name: 'Previous candidate' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bea Druga');
});

test('an application from Pracuj.pl says where it comes from', async ({ page }) => {
  Object.assign(backend.recruitment.candidates[0], {
    source: 'pracuj', mailFrom: null, mailSubject: 'Junior Trader', message: 'Location: Lublin',
    events: [{ id: '1', action: 'created', details: { source: 'pracuj' }, actor: null, createdAt: '2026-12-11T08:30:00Z' }],
  });
  await backend.as(BOARD);
  await page.goto('/recruitment');
  const row = page.locator('a[href="/recruitment/00000000-0000-4000-8000-00000000c001"]');
  await expect(row).toContainText('Pracuj.pl');
  await row.click();
  await expect(section(page, 'Application on Pracuj.pl')).toContainText('Location: Lublin');
  await expect(section(page, 'History')).toContainText('Application from Pracuj.pl');
});

test('a recruiter imports the package from Pracuj.pl; the second time nobody is new', async ({ page }) => {
  const form = (name: string) => strToU8(`Imię: ${name}\nNazwisko: Paczkowa\nEmail: ${name.toLowerCase()}@example.com\nNumer telefonu: 500000000\nLokalizacja w ogłoszeniu: Lublin\nData złożenia aplikacji (UTC): 01.12.2026 08:00:00\n\nWiadomość od kandydata\nTreść: Dzień dobry\n\nZgody:\nTak\n`);
  const file = {
    name: 'junior_trader_8000001.zip', mimeType: 'application/zip',
    buffer: Buffer.from(zipSync({
      '01_12_2026/iga_paczkowa_100000001/2026_12_01_iga_paczkowa.txt': form('Iga'),
      '01_12_2026/iga_paczkowa_100000001/cv.pdf': strToU8('%PDF-1.4'),
      '01_12_2026/ola_paczkowa_100000002/2026_12_01_ola_paczkowa.txt': form('Ola'),
    })),
  };
  await backend.as(RECRUITER);
  await page.goto('/recruitment');
  await page.getByRole('button', { name: 'Import from Pracuj.pl' }).click();
  await page.getByLabel('ZIP file from Pracuj.pl').setInputFiles(file);
  await expect(page.getByText('2 applications in the file, 2 new, 1 without a CV that can be opened.')).toBeVisible();
  await expect(page.getByLabel('Applies for')).toHaveValue('Junior trader');
  await page.getByLabel('Position').selectOption({ label: 'Junior Trader' });
  await page.getByRole('button', { name: 'Import 2 applications' }).click();
  await expect(page).toHaveURL(/\/recruitment$/);
  await expect(page.getByText('Iga Paczkowa')).toBeVisible();
  await expect(page.getByText('Ola Paczkowa')).toBeVisible();
  const sent = backend.recruitment.posts.filter((p) => p.step === 'candidate');
  expect(sent.map((p) => p.positionId)).toEqual(Array(2).fill('00000000-0000-4000-8000-00000000f001'));

  await page.goto('/recruitment/import');
  await page.getByLabel('ZIP file from Pracuj.pl').setInputFiles(file);
  await expect(page.getByText('2 applications in the file, 0 new.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
});

test('the candidate list searches while typing and sorts; both stay after a reload', async ({ page }) => {
  Object.assign(backend.recruitment.candidates[1], { fullName: 'Łucja Żak', phone: null, rating: 4 });
  await backend.as(BOARD);
  await page.goto('/recruitment');
  const names = page.locator('ul li a p.font-medium span.truncate');
  await expect(names).toHaveText(['Łucja Żak', 'Jan Testowy']);
  await expect(page.getByTestId('candidate-count')).toHaveText('2 cards');

  await page.getByLabel('Search candidates').pressSequentially('lucja');
  await expect(names).toHaveText(['Łucja Żak']);
  await expect(page.getByTestId('candidate-count')).toHaveText('1 of 2 cards');
  await page.getByLabel('Clear the search').click();
  await page.getByLabel('Search candidates').fill('600100200');
  await expect(names).toHaveText(['Jan Testowy']);
  await page.getByLabel('Clear the search').click();

  await page.getByLabel('Sort').selectOption('oldest');
  await expect(names).toHaveText(['Jan Testowy', 'Łucja Żak']);
  await expect(page).toHaveURL(/sort=oldest/);
  await page.reload();
  await expect(names).toHaveText(['Jan Testowy', 'Łucja Żak']);
  await page.getByLabel('Sort').selectOption('rating');
  await expect(names).toHaveText(['Łucja Żak', 'Jan Testowy']);
});

test('the candidate list filters by language, experience, place and more; the filters stay in the address @phone', async ({ page }) => {
  const [jan, anna] = backend.recruitment.candidates;
  Object.assign(anna, {
    fullName: 'Anna Próbna', source: 'pracuj', rating: 4,
    summary: { ...jan.summary!, summary: 'Runs a warehouse. Knows SAP well.', languages: ['angielski średni', 'polski – ojczysty'], location: 'Lublin, lubelskie', yearsExperience: 8 },
  });
  await backend.as(BOARD);
  await page.goto('/recruitment');
  const names = page.locator('ul li a p.font-medium span.truncate');
  const used = page.getByRole('group', { name: 'Filters in use' });
  await expect(names).toHaveText(['Anna Próbna', 'Jan Testowy']);

  // The search reads the whole summary, not only its first sentence.
  await page.getByLabel('Search candidates').fill('sap lublin');
  await expect(names).toHaveText(['Anna Próbna']);
  await page.getByLabel('Clear the search').click();

  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabel('Language', { exact: true }).selectOption('English');
  await expect(names).toHaveCount(2);
  await page.getByLabel('Level', { exact: true }).selectOption('B2');
  await expect(names).toHaveText(['Jan Testowy']);
  await page.getByLabel('Language 2').selectOption('Polish');
  await expect(page.getByText('No candidates match.')).toBeVisible();
  await used.getByRole('button', { name: 'Remove the filter: English B2 or higher' }).click();
  await expect(names).toHaveText(['Anna Próbna']);

  await page.reload();
  await expect(names).toHaveText(['Anna Próbna']);
  await used.getByRole('button', { name: 'Clear filters' }).click();
  await expect(names).toHaveCount(2);
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabel('Up to').selectOption('5');
  await page.getByLabel('Place').selectOption('rzeszow');
  await expect(names).toHaveText(['Jan Testowy']);
  await expect(page.getByRole('button', { name: 'Filters (2)' })).toBeVisible();

  // Back from a card: the same filters.
  await names.first().click();
  await expect(page.getByRole('heading', { name: 'Jan Testowy' })).toBeVisible();
  await page.goBack();
  await expect(used).toContainText('Rzeszów and Podkarpackie');
  await expect(names).toHaveText(['Jan Testowy']);
  // Also with the administrator's three buttons at the top nothing is wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the tick, the question mark and the cross filter the list, also together @phone', async ({ page }) => {
  const [jan, anna] = backend.recruitment.candidates;
  Object.assign(jan, { rating: 3 });
  Object.assign(anna, { fullName: 'Anna Próbna', rating: 5 });
  await backend.as(BOARD);
  await page.goto('/recruitment');
  const names = page.locator('ul li a p.font-medium span.truncate');
  const signs = page.getByRole('group', { name: 'Filter by rating' });
  await expect(names).toHaveCount(2);
  await signs.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(names).toHaveText(['Anna Próbna']);
  await signs.getByRole('button', { name: 'Maybe', exact: true }).click();
  await expect(names).toHaveCount(2);
  await signs.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(names).toHaveText(['Jan Testowy']);

  // Kept in the address, also after a card.
  await names.first().click();
  await expect(page.getByRole('heading', { name: 'Jan Testowy' })).toBeVisible();
  await page.goBack();
  await expect(signs.getByRole('button', { name: 'Maybe', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(names).toHaveText(['Jan Testowy']);
  await signs.getByRole('button', { name: 'Maybe', exact: true }).click();
  await signs.getByRole('button', { name: 'No', exact: true }).click();
  await expect(page.getByText('No candidates match.')).toBeVisible();
  // A No rejects the candidate: gone from the list in progress, still there under the cross.
  await signs.getByRole('button', { name: 'No', exact: true }).click();
  Object.assign(jan, { rating: 1, status: 'rejected' });
  await page.reload();
  await expect(names).toHaveText(['Anna Próbna']);
  await signs.getByRole('button', { name: 'No', exact: true }).click();
  await expect(names).toHaveText(['Jan Testowy']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the search keeps its room next to a position with a long name, on tablets and computers', async ({ page }) => {
  backend.recruitment.positions[0].title = 'Junior International Commodity Trader for Food Ingredients (Rzeszów)';
  await backend.as(BOARD);
  await page.goto('/recruitment');
  const search = page.getByLabel('Search candidates');
  await expect(search).toBeVisible();
  // iPad upright and on its side (with the side menu), a laptop, a big screen.
  for (const width of [834, 1024, 1210, 1440, 1920]) {
    await page.setViewportSize({ width, height: 834 });
    const boxes = await Promise.all([search, page.getByLabel('Status', { exact: true }), page.getByLabel('Position', { exact: true }), page.getByLabel('Sort'), page.getByRole('button', { name: 'Filters', exact: true })].map(async (l) => (await l.boundingBox())!));
    expect(boxes[0].width, `search at ${width}`).toBeGreaterThan(240);
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `overlap at ${width}`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `overflow at ${width}`).toBe(true);
  }
});

test('nothing on the card or in the tabs leaves its section on tablets and computers', async ({ page }) => {
  const [jan] = backend.recruitment.candidates;
  Object.assign(jan, {
    email: 'maximiliana.bardzodluganazwisko-testowa@poczta.example.com', appliedFor: 'Specjalista ds. Logistyki i Operacji Magazynowych', applications: 3, lastReceivedAt: '2026-12-29T15:51:00Z',
    mailSubject: 'Application: https://example.com/a-very-long-address-without-any-space-that-has-to-break-somewhere-in-the-middle/index.html',
  });
  await backend.as(BOARD);
  /** What sticks out of its section or of a scrolled box in it. */
  const outside = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('main section')].flatMap((section) => {
        const right = section.getBoundingClientRect().right;
        return [...section.querySelectorAll('*')]
          .filter((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            for (let box = el.parentElement; box && box !== section; box = box.parentElement) if (getComputedStyle(box).overflowX !== 'visible') return false;
            return !el.closest('.sr-only, select, svg') && Math.max(range.getBoundingClientRect().right, el.getBoundingClientRect().right) > right + 1;
          })
          .map((el) => `${section.querySelector('h2, h3')?.textContent}: ${el.tagName} ${el.textContent?.slice(0, 40)}`);
      }),
    );
  const fits = async (what: string) => {
    for (const width of [768, 834, 1024, 1210, 1440]) {
      await page.setViewportSize({ width, height: 834 });
      expect(await outside(), `${what} at ${width}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} at ${width}`).toBe(true);
    }
  };
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  await expect(section(page, 'Candidate')).toContainText('3 e-mails');
  await fits('the card');
  await page.getByRole('button', { name: 'Edit contact details' }).click();
  await page.getByRole('button', { name: 'Schedule interview' }).click();
  await expect(page.getByRole('form', { name: 'Schedule an interview' })).toBeVisible();
  await fits('the forms');
  await page.setViewportSize({ width: 1210, height: 834 });
  expect((await page.locator('input#e-mail').boundingBox())!.width).toBeGreaterThan(200);
  for (const tab of ['Positions', 'Other e-mails', 'Settings']) {
    await page.getByRole('link', { name: tab, exact: true }).click();
    await expect(page.getByRole('link', { name: tab, exact: true })).toHaveAttribute('aria-current', 'page');
    await fits(tab);
  }
});

test('an administrator deletes a candidate who asked for it', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  await page.getByRole('button', { name: 'Delete now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/recruitment$/);
  await expect(page.getByRole('link', { name: /Jan Testowy/ })).toHaveCount(1);
  expect(backend.recruitment.deletions).toEqual([{ reason: 'request' }]);
});

test('a recruiter adds a candidate by hand with the CV; no settings and no deleting', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment');
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add candidate' }).click();
  await page.getByLabel('Name').fill('Ewa Przykładowa');
  await page.getByLabel('E-mail').fill('ewa@example.com');
  await page.getByLabel('Position').selectOption({ label: 'Junior Trader' });
  await page.getByLabel('CV and other files').setInputFiles({ name: 'cv-ewa.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await page.locator('form').getByRole('button', { name: 'Add candidate' }).click();

  await expect(page.getByRole('heading', { name: 'Ewa Przykładowa' })).toBeVisible();
  await expect(section(page, 'Summary (AI)')).toContainText('Two years as a purchasing assistant.');
  await expect(section(page, /^Files/)).toContainText('cv-ewa.pdf');
  await expect(page.getByRole('button', { name: 'Delete now' })).toHaveCount(0);
  const create = backend.recruitment.posts.find((p) => p.action === 'create');
  expect(create).toMatchObject({ fullName: 'Ewa Przykładowa', email: 'ewa@example.com', positionId: '00000000-0000-4000-8000-00000000f001' });
});

test('positions: an administrator opens one; a recruiter only sees them', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment/positions');
  await page.getByLabel('Title').fill('Logistics Specialist');
  await page.getByRole('button', { name: 'Open position' }).click();
  await expect(page.getByText('Logistics Specialist')).toBeVisible();

  await backend.as(RECRUITER);
  await page.goto('/recruitment/positions');
  await expect(page.getByText('Junior Trader')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open position' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0);
});

test('positions: Edit changes the title; the candidates and the closing date stay', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment/positions');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByText('1 candidate · closed')).toBeVisible();
  const closedAt = backend.recruitment.positions[0].closedAt;

  await page.getByRole('button', { name: 'Edit Junior Trader' }).click();
  await page.getByLabel('Position title').fill('Something else');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Junior Trader')).toBeVisible();

  await page.getByRole('button', { name: 'Edit Junior Trader' }).click();
  await page.getByLabel('Position title').fill('Junior ICT');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit Junior ICT' })).toBeVisible();
  await expect(page.getByText('1 candidate · closed')).toBeVisible();
  const saved = backend.recruitment.posts.filter((p) => p.action === 'position.save').at(-1);
  expect(saved).toMatchObject({ id: '00000000-0000-4000-8000-00000000f001', title: 'Junior ICT' });
  expect(saved).not.toHaveProperty('open');
  expect(backend.recruitment.positions[0].closedAt).toBe(closedAt);

  await page.goto('/recruitment');
  await expect(page.locator('a[href="/recruitment/00000000-0000-4000-8000-00000000c001"]')).toContainText('Junior ICT');

  await backend.as(RECRUITER);
  await page.goto('/recruitment/positions');
  await expect(page.getByText('Junior ICT')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Edit/ })).toHaveCount(0);
});

test('without the permission Recruitment is not there', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/recruitment');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Recruitment' })).toHaveCount(0);
});

test('two cards of the same person become one (stage 2)', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  const hint = page.getByText('May be the same person').locator('..');
  await expect(hint).toContainText('jan.t@example.org');
  await hint.getByRole('button', { name: 'Merge into this card' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Merge' }).click();
  await expect(page.getByText('May be the same person')).toHaveCount(0);
  await expect(section(page, /^Files \(2\)/)).toContainText('CV_2026.pdf');
  await expect(section(page, 'Candidate')).toContainText('2 e-mails');
  await expect(section(page, 'History')).toContainText('Merged: another application of');

  await page.goto('/recruitment');
  await expect(page.getByRole('link', { name: /Jan Testowy/ })).toHaveCount(1);
  await expect(page.getByRole('link', { name: /Jan Testowy/ })).toContainText('×2');
});

test('an e-mail to the candidate from a template sets the status (stage 2)', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  const mail = section(page, /^E-mails with the candidate/);
  await mail.getByLabel('Template').selectOption({ label: 'Rejection (EN)' });
  await expect(mail.getByLabel('E-mail')).toHaveValue(/^Hi Jan,\n\nThank you for applying for Junior Trader\./);
  await expect(mail.getByLabel('E-mail')).toHaveValue(/Rita Recruiter$/);
  await expect(mail.getByLabel('Then set the status')).toHaveValue('rejected');
  const signature = mail.getByTestId('mail-signature').locator('iframe').contentFrame();
  await expect(signature.getByText('Recruitment Specialist')).toBeVisible();
  await expect(signature.getByText('+48 600 000 000')).toBeVisible();
  await mail.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  await expect(mail).toContainText('E-mails with the candidate (1)');
  await expect(section(page, 'Candidate').locator('span', { hasText: /^Rejected$/ })).toBeVisible();
  expect(backend.recruitment.sent).toEqual([{ to: 'jan.testowy@example.com', subject: 'Your application to Nutri Partners', body: expect.stringContaining('We will not continue this time.') }]);

  // Without a position {position} has to be written in before sending.
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c002');
  const other = section(page, /^E-mails with the candidate/);
  await other.getByLabel('Template').selectOption({ label: 'Interview invitation (EN)' });
  await expect(other).toContainText('Fill in {position} before sending.');
  await expect(other.getByRole('button', { name: 'Send' })).toBeDisabled();
  const body = other.getByLabel('E-mail');
  await body.fill((await body.inputValue()).replace('{position}', 'the Logistics Specialist role'));
  await expect(other.getByRole('button', { name: 'Send' })).toBeEnabled();
});

test('Recruitment administration keeps the e-mail templates (stage 2)', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/recruitment/settings');
  const templates = section(page, 'E-mail templates');
  await expect(templates).toContainText('Interview invitation (EN)');
  await templates.getByRole('button', { name: 'New template' }).click();
  await templates.getByLabel('Name').fill('Offer (EN)');
  await templates.getByLabel('Subject').fill('Our offer');
  await templates.getByLabel('After sending, set the status').selectOption('offer');
  await templates.getByRole('button', { name: 'Save' }).click();
  await expect(templates).toContainText('Offer (EN)');
  await expect(templates).toContainText('sets Offer');
  expect(backend.recruitment.templates.find((t) => t.name === 'Offer (EN)')).toMatchObject({ subject: 'Our offer', setsStatus: 'offer' });
});

// Stage 3 (13.12.2026): one time chosen by us, the participants, online or at an office, clashes as a warning.
const inDays = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date(Date.now() + days * 86_400_000));

test('a recruiter schedules an interview at an office, sees the clashes and sends the details', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  const interviews = section(page, /^Interviews/);
  await expect(interviews).toContainText('No interviews yet.');
  await interviews.getByRole('button', { name: 'Schedule interview' }).click();

  const day = inDays(10);
  await page.getByLabel('Date', { exact: true }).fill(day);
  await page.getByLabel('Time (Polish time)').fill('10:00');
  await page.getByLabel('On site').check();
  await page.getByLabel('Office').selectOption({ label: 'Lublin · Example Street 1, Lublin, Poland' });

  // A colleague on leave: a warning, and a note that he does not see the CV.
  await page.getByLabel('Marek Sales').check();
  await expect(page.getByRole('alert')).toContainText('Marek Sales: Absent, all day');
  await expect(interviews).toContainText('Marek Sales does not see the candidate');
  await page.getByLabel('Marek Sales').uncheck();
  await page.getByLabel('Lena Lublin').check();
  await expect(page.getByRole('status').filter({ hasText: 'No clashes found.' })).toBeVisible();

  // The e-mail to the candidate is filled in from the template.
  await expect(page.getByLabel('Send the details to the candidate (jan.testowy@example.com)')).toBeChecked();
  const [y, m, d] = day.split('-');
  await expect(page.getByLabel('E-mail with the details')).toHaveValue(new RegExp(`Date: ${d}\\.${m}\\.${y}\\nTime: 10:00–11:00\\nPlace: Nutri Partners, Example Street 1, Lublin, Poland`));
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Schedule' }).click();

  await expect(interviews.getByRole('article')).toContainText('Nutri Partners, Example Street 1, Lublin, Poland');
  await expect(interviews.getByRole('article')).toContainText('Lena Lublin');
  await expect(section(page, 'Candidate').locator('span', { hasText: /^Interview$/ })).toBeVisible();
  expect(backend.recruitment.sent).toHaveLength(1);
  expect(backend.recruitment.sent[0].body).toContain('Time: 10:00–11:00');
  expect(backend.recruitment.sent[0].body).toMatch(/here:\nhttp:\/\/[^/]+\/interview\/[0-9a-f]{64}\n/);
  const saved = backend.recruitment.posts.find((p) => p.action === 'interview.save')!;
  expect(saved).toMatchObject({ date: day, time: '10:00', duration: 60, mode: 'onsite', people: expect.arrayContaining(['00000000-0000-4000-8000-00000000a001']) });
  await expect(section(page, 'History')).toContainText('Interview scheduled');

  // Another interview of the same people at the same time is a clash.
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c002');
  await section(page, /^Interviews/).getByRole('button', { name: 'Schedule interview' }).click();
  await page.getByLabel('Date', { exact: true }).fill(day);
  await page.getByLabel('Time (Polish time)').fill('10:30');
  await page.getByLabel('Lena Lublin').check();
  await expect(page.getByRole('alert')).toContainText('Lena Lublin: Another interview, 10:00–11:00');
  await expect(page.getByRole('alert')).toContainText('You can still schedule it.');
});

test('participants rate an interview that has started; a later one can be moved or cancelled', async ({ page }) => {
  const c = backend.recruitment.candidates[0];
  const me = '00000000-0000-4000-8000-' + Buffer.from(RECRUITER.email).toString('hex').slice(0, 12);
  const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  c.interviews = [
    { id: '00000000-0000-4000-8000-0000000a0002', startsAt: at(48), endsAt: at(49), mode: 'online', officeId: null, place: null, meetingUrl: 'https://meet.example.com/abc', status: 'scheduled', createdBy: me, inCalendar: false, candidateAnswer: null, candidateNote: null, candidateAnsweredAt: null, people: [{ id: me, name: 'Rita Recruiter', response: null, rating: null, note: null, ratedAt: null }] },
    { id: '00000000-0000-4000-8000-0000000a0001', startsAt: at(-2), endsAt: at(-1), mode: 'online', officeId: null, place: null, meetingUrl: null, status: 'scheduled', createdBy: me, inCalendar: false, candidateAnswer: null, candidateNote: null, candidateAnsweredAt: null, people: [{ id: me, name: 'Rita Recruiter', response: null, rating: null, note: null, ratedAt: null }, { id: '00000000-0000-4000-8000-00000000a001', name: 'Lena Lublin', response: null, rating: 3, note: 'Shy but solid.', ratedAt: at(-1) }] },
  ];
  await backend.as(RECRUITER);
  await page.goto(`/recruitment/${c.id}`);
  const later = section(page, /^Interviews/).getByRole('article').nth(0);
  const done = section(page, /^Interviews/).getByRole('article').nth(1);

  await expect(done).toContainText('Done');
  await done.getByRole('button', { name: 'Yes', exact: true }).click();
  await done.getByLabel('Your note on the interview').fill('Great questions.');
  await done.getByRole('button', { name: 'Save rating' }).click();
  await expect(done.getByRole('img', { name: 'Rating: Yes' })).toBeVisible();
  await expect(done.getByRole('img', { name: 'Rating: Maybe' })).toBeVisible();
  await expect(done).toContainText('Great questions.');
  await expect(section(page, 'History')).toContainText('Interview rated: Yes');

  // The later one: no rating yet; moved by half an hour, then cancelled.
  await expect(later.getByRole('button', { name: 'Save rating' })).toHaveCount(0);
  await later.getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Time (Polish time)').fill(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Warsaw' }).format(new Date(Date.now() + 48.5 * 3_600_000)).replace(/\d$/, '0'));
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(section(page, 'History')).toContainText('Interview changed');
  await section(page, /^Interviews/).getByRole('article').first().getByRole('button', { name: 'Cancel interview' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel interview' }).click();
  await expect(section(page, /^Interviews/).getByRole('article').first()).toContainText('Cancelled');
});

// Stage 3b (13.12.2026): the candidate confirms or asks for another time from the link in the e-mail, without signing in.
test('the candidate answers from the link and the answer shows on the card', async ({ page }) => {
  const c = backend.recruitment.candidates[0];
  const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const id = '00000000-0000-4000-8000-0000000a0003';
  c.interviews = [{ id, startsAt: at(72), endsAt: at(73), mode: 'online', officeId: null, place: null, meetingUrl: 'https://meet.example.com/xyz', status: 'scheduled', createdBy: null, inCalendar: false, candidateAnswer: null, candidateNote: null, candidateAnsweredAt: null, people: [] }];
  const token = id.replace(/-/g, '').repeat(2);

  await page.goto(`/interview/${token}`);
  await expect(page.getByRole('heading', { name: /Interview at Nutri Partners/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://meet.example.com/xyz' })).toBeVisible();
  await page.getByRole('button', { name: /I need another time/ }).click();
  await page.getByLabel(/When suits you/).fill('Any day after 14:00.');
  await page.getByRole('button', { name: /Send/ }).click();
  await expect(page.getByRole('status')).toContainText('we will propose another time');
  expect(c.interviews[0]).toMatchObject({ candidateAnswer: 'reschedule', candidateNote: 'Any day after 14:00.' });

  await page.getByRole('button', { name: /I will attend/ }).click();
  await expect(page.getByRole('status')).toContainText('your attendance is confirmed');
  await expect(page.getByRole('button', { name: /I will attend/ })).toBeDisabled();

  // A wrong link says so.
  await page.goto(`/interview/${'0'.repeat(64)}`);
  await expect(page.getByRole('alert')).toContainText('This link is not valid.');

  await backend.as(RECRUITER);
  await page.goto(`/recruitment/${c.id}`);
  await expect(section(page, /^Interviews/).getByRole('article')).toContainText('The candidate confirmed');
  await expect(section(page, 'History')).toContainText('The candidate confirmed the interview');
});

test('a reply of the candidate to join@ shows on the card and can be answered (stage 4)', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c002');
  const mail = section(page, /^E-mails with the candidate/);
  await expect(mail).toContainText('E-mails with the candidate (1)');
  const reply = mail.getByTestId('candidate-reply');
  await expect(reply).toContainText('Reply from the candidate: Re: Your application to Nutri Partners');
  await expect(reply).toContainText('Thank you, Tuesday at 10 works for me.');
  await reply.getByRole('button', { name: 'Reply' }).click();
  await expect(mail.getByLabel('Subject')).toHaveValue('Re: Your application to Nutri Partners');
  await expect(mail.getByLabel('E-mail')).toBeFocused();
});

test('a note asks a colleague for an opinion with @, also on a phone @phone', async ({ page }) => {
  await backend.as(RECRUITER);
  await page.goto('/recruitment/00000000-0000-4000-8000-00000000c001');
  const note = page.getByLabel('New note');
  await note.click();
  await note.pressSequentially('Dobry kandydat, @le');
  const pick = page.getByRole('group', { name: 'Mention' }).getByRole('button', { name: 'Lena Lublin' });
  await expect(pick).toBeVisible();
  await pick.click();
  await expect(note).toHaveValue('Dobry kandydat, @Lena Lublin ');
  await expect(note).toBeFocused();
  await note.pressSequentially('co sadzisz?');
  await expect(section(page, /^Notes/)).toContainText('Lena Lublin will get a notification and an e-mail.');
  await expect(page.getByRole('group', { name: 'Mention' })).toHaveCount(0);
  // Someone without Recruitment cannot open the card, so is not suggested.
  await note.pressSequentially(' @mar');
  await expect(page.getByRole('group', { name: 'Mention' })).toHaveCount(0);
  await note.fill('Dobry kandydat, @Lena Lublin co sadzisz?');
  if (process.env.SHOT) await section(page, /^Notes/).screenshot({ path: `/tmp/note-${page.viewportSize()!.width}.png` });
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(section(page, /^Notes/)).toContainText('@Lena Lublin co sadzisz?');
  await expect(note).toHaveValue('');
});
