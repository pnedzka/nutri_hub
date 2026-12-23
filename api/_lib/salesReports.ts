// Monthly reports of Sales performance (shared/salesReports.ts): the facts from the central database go to Claude,
// which writes the text in Polish; the server checks its shape and saves facts and text in reports.snapshots
// (db/central/sales_monthly_reports.sql). Served through api/_lib/sales.ts (?resource=sales), and run by the daily job
// on the 1st of the month for the month before (api/_lib/daily.ts).
//
// The facts name clients and people: they go only to the Claude API and back to administrators; nothing of them goes
// to the logs or Sentry (only a code). ANTHROPIC_API_KEY (and ANTHROPIC_WORKSPACE_ID when the key is not scoped to a
// workspace) are in the project's variables; SALES_REPORT_MODEL may name another model.

import Anthropic from '@anthropic-ai/sdk';
import {
  TEAM_SCHEMA,
  TRADER_SCHEMA,
  monthNamePl,
  toTeamText,
  toTraderText,
  type SalesReport,
  type SalesReports,
  type TeamFacts,
  type TraderFacts,
} from '../../shared/salesReports.js';
import { logAiCall } from './aiCosts.js';
import { centralDb } from './central.js';
import { HttpError } from './http.js';
import { logError } from './monitoring.js';

const DEFAULT_MODEL = 'claude-opus-5-6';
/** One report is a few minutes at most; the function may run 300 s (vercel.json). */
const TIMEOUT_MS = 240_000;

let client: Anthropic | null = null;

function claude(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) throw new HttpError(503, 'Reports need ANTHROPIC_API_KEY in the project variables. Tell your administrator.');
  const workspaceId = process.env.ANTHROPIC_WORKSPACE_ID?.trim();
  client ??= new Anthropic({
    maxRetries: 1,
    timeout: TIMEOUT_MS,
    ...(workspaceId ? { defaultHeaders: { 'anthropic-workspace-id': workspaceId } } : {}),
  });
  return client;
}

const model = () => process.env.SALES_REPORT_MODEL?.trim() || DEFAULT_MODEL;

type Fn = 'sales_report_facts' | 'sales_report_team_facts' | 'sales_report_save' | 'sales_report' | 'sales_reports' | 'sales_report_edit' | 'sales_report_approve';

async function rpc<T>(fn: Fn, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await centralDb().schema('dashboard_api').rpc(fn, args);
  if (error) {
    if (error.code === 'P0001') throw new HttpError(400, error.message);
    logError(`sales.${fn}`, new Error(`dashboard_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
    throw new HttpError(
      error.code?.startsWith('PGRST') ? 503 : 500,
      error.code?.startsWith('PGRST')
        ? 'The central database is not ready for monthly reports yet (dashboard_api.sales_report*). Tell your administrator.'
        : 'The central database did not answer. Try again in a moment.',
    );
  }
  return data as T;
}

const COMMON = `Piszesz miesięczne raporty sprzedażowe dla zarządu Nutri Partners: polskiej firmy handlowej B2B, która sprzedaje
składniki żywności, suplementów i pasz (m.in. białka, ekstrakty, aminokwasy, witaminy) klientom w Europie i kupuje je
u dostawców, także w Azji. Handlowcy (ICT) prowadzą własnych klientów; kontrakty sprzedaży są w EUR.

Zasady:
- Pisz po polsku, rzeczowo, krótko, w pełnych zdaniach. Bez marketingowego tonu, bez emotikon, bez nagłówków Markdown.
- Opieraj się wyłącznie na faktach z JSON. Nie wymyślaj liczb, klientów, produktów ani zdarzeń. Gdy czegoś brakuje,
  napisz, że brakuje danych. Liczby podawaj tak jak w danych (EUR, kg), zaokrąglone czytelnie (np. 125 400 EUR).
- Kwoty to wartość kontraktów sprzedaży, nie marża: marż jeszcze nie liczymy (brak kosztów zakupu). Telefonów i
  spotkań jeszcze nie ma w danych: nie oceniaj ich.
- Maile: "threads" to rozmowy z klientami ze skrzynki handlowca (zapytanie, oferta, zamówienie, ostatnia wiadomość,
  streszczenie AI ostatniego maila). "email" to statystyki miesiąca, "teamEmail" średnia zespołu. Dane z maili są
  od daty "emailDataSince"; jeśli skrzynka nie jest podłączona (mailboxes = 0), nie oceniaj maili.
- Kontrakty miesiąca z wartością 0 lub "linesWithoutValue" > 0 to rzeczy do sprawdzenia, nie sukces ani porażka.
- "owned" = klient przypisany temu handlowcowi; sprzedaż klientowi nieprzypisanemu warto zaznaczyć.
- Jeżeli miesiąc się jeszcze nie skończył (period.complete = false), zaznacz, że raport jest częściowy.
- Nie oceniaj ludzi personalnie; oceniaj wyniki i działania. Rekomendacje mają być konkretne (kto, co, z kim).`;

const TRADER_SYSTEM = `${COMMON}

Raport handlowca:
- rating: jedno zdanie z oceną miesiąca (np. "Dobry miesiąc: ...", "Słaby miesiąc: ...").
- summary: po 1–3 zdania o kontraktach, klientach, rynku (kraje, produkty), mailach i ryzykach.
- contractNotes: kontrakty do sprawdzenia (pusta lista, gdy nic).
- emailNotes: co pokazują maile: tempo odpowiedzi na tle zespołu, liczba ofert do zapytań, follow-upy.
- apexNotes: propozycje BID SELL z Apex i co z nich wyszło (gdy brak, napisz to jednym zdaniem).
- pipeline: do 10 najważniejszych otwartych rozmów z "threads" (klient = company albo domena, kraj, temat = produkt i
  ilość, etap: "Zapytanie", "Oferta wysłana", "Negocjacje", "Czeka na naszą odpowiedź" itp.). Bez zamkniętych.
- lost: rozmowy wyraźnie stracone lub zamarłe (brak odpowiedzi klienta po ofercie), z powodem, jeśli widać.
- risks: 2–5 ryzyk. recommendations: 3–5 konkretnych kroków na następny miesiąc.`;

const TEAM_SYSTEM = `${COMMON}

Raport zespołu:
- rating: jedno zdanie o miesiącu całego zespołu.
- intro: 2–4 zdania: wynik zespołu, zmiana do poprzedniego miesiąca, kto ciągnie wynik.
- conclusions: 3–6 wniosków przekrojowych (koncentracja klientów, różnice w tempie odpowiedzi, wykorzystanie Apex,
  kontrakty do sprawdzenia). Oceny handlowców z ich raportów są w "traders[].rating".
- opportunities: do 10 największych szans z "openOffers" (klient, handlowiec, temat, szacunkowa wartość tylko gdy
  wynika z danych, w przeciwnym razie "–", etap).
- risks: 2–5 ryzyk zespołu. recommendations: 3–5 kroków dla zarządu.`;

async function write(system: string, schema: { [key: string]: unknown }, facts: unknown, title: string): Promise<unknown> {
  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await claude().beta.messages.create({
      model: model(),
      max_tokens: 16000,
      // On a refusal the API re-runs the request on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
      system,
      messages: [{ role: 'user', content: `${title}\n\nDane (JSON):\n${JSON.stringify(facts)}` }],
    });
  } catch (error) {
    logError('sales.report.claude', error instanceof Anthropic.APIError ? new Error(`Claude API ${error.status ?? 'error'}`) : new Error('Claude API unreachable'));
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw new HttpError(503, 'The Claude API key of the Intranet was refused. Tell your administrator.');
    }
    throw new HttpError(502, 'Claude did not answer. Try again in a moment.');
  }
  logAiCall('sales-reports', message);
  if (message.stop_reason !== 'end_turn') {
    logError('sales.report.claude', new Error(`Claude stopped: ${message.stop_reason}`));
    throw new HttpError(502, 'Claude could not write this report. Try again.');
  }
  const answer = message.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  try {
    return JSON.parse(answer);
  } catch {
    // Not the answer itself: it quotes the facts.
    logError('sales.report.claude', new Error('Claude answer is not valid JSON'));
    throw new HttpError(502, 'Claude answered in a wrong format. Try again.');
  }
}

/** Writes and saves the report of one trader (employeeId) or of the team (null) for a month (YYYY-MM-01). */
export async function generateReport(month: string, employeeId: number | null, actor: string): Promise<SalesReport> {
  if (employeeId == null) {
    const facts = await rpc<TeamFacts | null>('sales_report_team_facts', { p_month: month });
    if (!facts) throw new HttpError(500, 'The central database returned no facts.');
    const text = toTeamText(await write(TEAM_SYSTEM, TEAM_SCHEMA, facts, `Raport zespołu sprzedaży za ${monthNamePl(month)}.`));
    if (!text) throw new HttpError(502, 'Claude wrote an empty report. Try again.');
    return rpc<SalesReport>('sales_report_save', { p_month: month, p_employee_id: null, p_metrics: facts, p_report: text, p_model: model(), p_actor: actor });
  }
  const facts = await rpc<TraderFacts | null>('sales_report_facts', { p_month: month, p_employee_id: employeeId });
  if (!facts) throw new HttpError(404, 'This person is not in the sales reports.');
  const name = facts.trader?.fullName ?? 'handlowiec';
  const text = toTraderText(await write(TRADER_SYSTEM, TRADER_SCHEMA, facts, `Raport handlowca ${name} za ${monthNamePl(month)}.`));
  if (!text) throw new HttpError(502, 'Claude wrote an empty report. Try again.');
  return rpc<SalesReport>('sales_report_save', { p_month: month, p_employee_id: employeeId, p_metrics: facts, p_report: text, p_model: model(), p_actor: actor });
}

export const listReports = (month: string | null) => rpc<SalesReports>('sales_reports', { p_month: month });

export async function getReport(id: number): Promise<SalesReport> {
  const report = await rpc<SalesReport | null>('sales_report', { p_id: id });
  if (!report) throw new HttpError(404, 'Report not found.');
  return report;
}

/** The board's corrections: the text of a draft, checked like Claude's answer. */
export async function editReport(id: number, value: unknown, actor: string): Promise<SalesReport> {
  const current = await getReport(id);
  const text = current.scope === 'team' ? toTeamText(value) : toTraderText(value);
  if (!text) throw new HttpError(400, 'The rating (one line on the month) cannot be empty.');
  return rpc<SalesReport>('sales_report_edit', { p_id: id, p_report: text, p_actor: actor });
}

export const approveReport = (id: number, approved: boolean, actor: string) =>
  rpc<SalesReport>('sales_report_approve', { p_id: id, p_approved: approved, p_actor: actor });

/**
 * The whole month: every trader in the ranking (a few at a time), then the team (its report reads the traders'
 * ratings). A failed trader does not stop the rest. Used by the daily run on the 1st.
 */
export async function generateMonth(month: string, actor: string): Promise<{ written: number; failed: number }> {
  const { traders } = await listReports(month);
  let written = 0;
  let failed = 0;
  const queue = [...traders];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        await generateReport(month, next.employeeId, actor);
        written++;
      } catch (error) {
        failed++;
        logError('sales.report.month', error instanceof HttpError ? new Error(`report failed (${error.status})`) : error);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  try {
    await generateReport(month, null, actor);
    written++;
  } catch (error) {
    failed++;
    logError('sales.report.month', error instanceof HttpError ? new Error(`team report failed (${error.status})`) : error);
  }
  return { written, failed };
}
