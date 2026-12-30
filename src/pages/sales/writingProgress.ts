// The progress shown while Claude writes a monthly report (ReportWriting.tsx). The server answers once, at the end, so
// inside one report the bar is an estimate from the time the last reports took in this browser; in a run of the whole
// month every finished report is a real step. The bar never says 100% before the answer is here.

/** The first report on production took about a minute (29.12.2026). */
export const DEFAULT_MS = 60_000;
const KEY = 'sales-report-ms';

export interface Stage {
  /** What Claude has in hand: the parts follow the order of the report (TRADER_SCHEMA / TEAM_SCHEMA). */
  label: string;
  /** The share of one report where this part ends. */
  until: number;
}

export const TRADER_STAGES: Stage[] = [
  { label: 'Contracts and customers', until: 0.28 },
  { label: 'E-mails and reply times', until: 0.46 },
  { label: 'Apex proposals', until: 0.58 },
  { label: 'Open and lost inquiries', until: 0.78 },
  { label: 'Risks and next steps', until: 1 },
];

export const TEAM_STAGES: Stage[] = [
  { label: 'Results of the team', until: 0.28 },
  { label: 'Ratings of the traders', until: 0.46 },
  { label: 'Customer inquiries', until: 0.62 },
  { label: 'Biggest opportunities', until: 0.8 },
  { label: 'Risks and next steps', until: 1 },
];

/** Loading lines in the spirit of The Sims. About the work and the trade, never about a person or their results. */
export const LINES = [
  'Reticulating sales pipelines…',
  'Loading the mood of the market…',
  'Populating the neighbourhood with customers…',
  'Waking up the spreadsheets…',
  'Teaching commas to stay inside numbers…',
  'Weighing whey, one scoop at a time…',
  'Untangling e-mail threads…',
  'Calibrating the handshake simulator…',
  'Asking the containers how the trip went…',
  'Brewing coffee for the logistics team…',
  'Translating “let me get back to you”…',
  'Polishing the purchase orders…',
  'Counting amino acids (twice)…',
  'Inviting suppliers to the community…',
  'Aligning pallets with the stars…',
  'Negotiating with the decimal point…',
  'Simulating Monday morning…',
  'Adding a pinch of vitamin C…',
  'Looking for the follow-up that hid in drafts…',
  'Convincing the charts to go up…',
  'Generating small talk about the weather…',
  'Dusting off the certificates of analysis…',
  'Raising the social need of the inbox…',
  'Putting the kettle on for the board…',
];

/** 0–0.99 of one report after `elapsed` ms: even to 90% in the expected time, then slower and slower. */
export function share(elapsed: number, expected: number): number {
  const t = Math.max(0, elapsed) / Math.max(1, expected);
  return t <= 1 ? 0.9 * t : 0.9 + 0.09 * (1 - Math.exp(1 - t));
}

export function stageAt(stages: Stage[], part: number): number {
  const i = stages.findIndex((s) => part < s.until);
  return i < 0 ? stages.length - 1 : i;
}

/** A new order of the lines for every run, so the same first line does not greet the board each time. */
export function shuffled<T>(items: T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** How long a report is expected to take: remembered between visits; without storage the default. */
export function expectedMs(): number {
  try {
    const ms = Number(localStorage.getItem(KEY));
    return ms >= 5_000 && ms <= 300_000 ? ms : DEFAULT_MS;
  } catch {
    return DEFAULT_MS;
  }
}

/** Half the old value, half the new one: one slow answer does not spoil the next bar. */
export function rememberMs(ms: number) {
  try {
    localStorage.setItem(KEY, String(Math.round((expectedMs() + ms) / 2)));
  } catch {
    // Private window: the default stays.
  }
}
