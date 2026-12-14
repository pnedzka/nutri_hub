// "Mailbox in the knowledge base" (My profile): a person connects their company mailbox to the central database
// themselves. The server (api/_lib/mailbox.ts) checks the password with the mail server, stores it only in n8n (as an
// IMAP credential) and creates an n8n workflow from buildIngestWorkflow() that copies Inbox, Sent and Spam to raw.emails.
// The central database (db/central/mailbox_api.sql) keeps only the state of the connection.
//
//   GET    /api/people?resource=mailbox            → MailboxStatus (the signed-in person's mailbox), or
//                                                   { available: false, missing? } until the hub is set up for it
//                                                   (missing: names of the settings, for administrators only)
//   GET    /api/people?resource=mailbox&view=all   → { mailboxes: MailboxOverview[] } (administrators)
//   POST   /api/people?resource=mailbox  body { password, consent: true } → MailboxStatus (+ history: the first part
//                                                   of the older e-mails is read right away)
//   POST   /api/people?resource=mailbox&action=history  body { password, cursor } → MailboxStatus (+ history), until done
//   DELETE /api/people?resource=mailbox            → MailboxStatus (stops collecting; e-mails already saved stay)

/** hub: connected in the hub; manual: added by an administrator in n8n (e.g. j.chrobak@); none: never connected. */
export type MailboxSource = 'hub' | 'manual' | 'none';

export interface MailboxStatus {
  mailbox: string;
  source: MailboxSource;
  status: 'connected' | 'disconnected';
  /** Collecting has stopped although the mailbox is connected (the n8n workflow is off or missing). */
  stopped: boolean;
  historySince: string | null;
  connectedAt: string | null;
  mailsIn: number;
  mailsOut: number;
  lastInAt: string | null;
  lastOutAt: string | null;
  waitingForAi: number;
  /** After connecting or POST …&action=history: how far reading the older e-mails got. */
  history?: HistoryProgress;
}

export interface MailboxOverview {
  mailbox: string;
  owner: string | null;
  team: string | null;
  source: Exclude<MailboxSource, 'none'>;
  status: 'connected' | 'disconnected';
  connectedAt: string | null;
  historySince: string | null;
  mailsIn: number;
  mailsOut: number;
  lastInAt: string | null;
  lastOutAt: string | null;
}

export class MailboxInputError extends Error {}

/** The body of POST: the mailbox password (never stored by the hub) and the person's consent. */
export function connectInput(body: unknown): { password: string } {
  const b = (body ?? {}) as { password?: unknown; consent?: unknown };
  if (b.consent !== true) throw new MailboxInputError('Please confirm that you agree to connect your mailbox.');
  if (typeof b.password !== 'string' || !b.password) throw new MailboxInputError('Enter the password of your mailbox.');
  if (b.password.length > 256) throw new MailboxInputError('The password is too long.');
  return { password: b.password };
}

/** Only company mailboxes can be connected: the sign-in address in one of the company domains. */
export function isCompanyMailbox(email: string, domains: readonly string[]): boolean {
  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  return domains.includes(email.slice(at + 1).toLowerCase());
}

/** The Sent folder on the mail server: the one marked \Sent, otherwise a usual name, otherwise "Sent". */
export function pickSentFolder(folders: readonly { path: string; specialUse?: string | null }[]): string {
  const marked = folders.find((f) => f.specialUse === '\\Sent');
  if (marked) return marked.path;
  const named = folders.find((f) => /^(inbox[./])?(sent|sent items|sent messages|sent mail|wysłane|elementy wysłane)$/i.test(f.path));
  return named?.path ?? 'Sent';
}

/**
 * The Spam folder on the mail server (enquiries sometimes land there): the one marked \Junk, otherwise a usual name,
 * otherwise none (then Spam is not read).
 */
export function pickSpamFolder(folders: readonly { path: string; specialUse?: string | null }[]): string | null {
  const marked = folders.find((f) => f.specialUse === '\\Junk');
  if (marked) return marked.path;
  const named = folders.find((f) => /^(inbox[./])?(spam|junk|junk e-mail|junk email|wiadomości-śmieci)$/i.test(f.path));
  return named?.path ?? null;
}

/** Collecting has probably stopped when nothing came in for this many days (e.g. the password was changed). */
export const QUIET_DAYS = 4;

export function isQuiet(status: Pick<MailboxStatus, 'status' | 'lastInAt' | 'connectedAt'>, now = new Date()): boolean {
  if (status.status !== 'connected') return false;
  const last = status.lastInAt ?? status.connectedAt;
  if (!last) return false;
  return now.getTime() - new Date(last).getTime() > QUIET_DAYS * 86_400_000;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A date as the IMAP SINCE search of n8n expects it ("October 12, 2026"); the time of day is ignored. */
export function imapSince(date: Date): string {
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/**
 * Where a folder starts being read: `historyDays` back on the first connection; on reconnecting, a day before the
 * last e-mail of that folder already saved, so mail is not read (and paid for in n8n executions) twice.
 */
export function readFrom(lastAt: string | null, historyDays: number, now = new Date()): Date {
  const start = lastAt ? new Date(lastAt).getTime() - 86_400_000 : now.getTime() - historyDays * 86_400_000;
  return new Date(Math.min(start, now.getTime()));
}

// The same query and mapping as in "Central DB - Mail ingest" (j.chrobak@ and purchase@), so every mailbox lands in
// raw.emails the same way. Duplicates are skipped (unique mailbox + message_id).
// raw.emails.folder: null for Inbox and Sent, 'spam' for Spam (central-db/mail_spam_folder.sql filters Spam before AI).
const INSERT_QUERY = `insert into raw.emails(mailbox, message_id, thread_key, in_reply_to, direction, from_address, to_addresses, cc_addresses, subject, body_text, attachments, sent_at, folder)
select j->>'mailbox', j->>'messageId', j->>'thread', j->>'inReplyTo', j->>'direction', lower(j->>'from'),
  array(select lower(jsonb_array_elements_text(j->'to'))), array(select lower(jsonb_array_elements_text(j->'cc'))),
  j->>'subject', j->>'body', coalesce(j->'attachments', '[]'::jsonb), (j->>'date')::timestamptz, nullif(j->>'folder', '')
from (select $1::jsonb j) s
on conflict (mailbox, message_id) do nothing;`;

const INSERT_VALUES = String.raw`={{ [JSON.stringify({ mailbox: $json.np_mailbox, direction: $json.np_direction, messageId: $json.messageId || ($json.np_mailbox + ":" + ($json.date || "") + ":" + ($json.subject || "")), inReplyTo: $json.inReplyTo || null, thread: [].concat($json.references || [])[0] || $json.inReplyTo || $json.messageId || null, from: (($json.from && $json.from.value) || []).map(v => v.address)[0] || null, to: [].concat($json.to || []).flatMap(t => (t.value || []).map(v => v.address)), cc: [].concat($json.cc || []).flatMap(t => (t.value || []).map(v => v.address)), subject: $json.subject || null, body: String($json.text || String($json.html || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).slice(0, 100000), attachments: JSON.parse($json.np_attachments || "[]"), date: $json.date || null, folder: $json.np_folder || null })] }}`;

const ATTACHMENTS = '={{ JSON.stringify(Object.values($binary || {}).map(b => ({ name: b.fileName, type: b.mimeType, size: b.fileSize }))) }}';

export const workflowName = (mailbox: string) => `Central DB - Mail ingest - ${mailbox}`;

export interface IngestWorkflowInput {
  mailbox: string;
  imapCredential: { id: string; name: string };
  dbCredential: { id: string; name: string };
  sentFolder: string;
  /** The Spam folder (pickSpamFolder), or null when the mailbox has none. */
  spamFolder?: string | null;
  /** Where Inbox, Sent and Spam start being read (readFrom); Spam starts with Inbox when not given. */
  since: { in: Date; out: Date; spam?: Date };
  errorWorkflowId?: string;
  /**
   * The n8n sub-workflow "Central DB - Invoice files (PDF)": it saves PDF attachments that look like invoices to
   * raw.email_files in nutri-central-db and forwards them to invoices@nutripartners.co. Called for every e-mail;
   * its failure does not stop saving the e-mail itself.
   */
  invoiceFilesWorkflowId?: string;
}

const INVOICE_FILES = 'Faktury PDF -> baza';

/** The n8n workflow of one mailbox: Inbox, Sent and Spam (not marked as read) → raw.emails (+ invoice PDFs, if set). */
export function buildIngestWorkflow(input: IngestWorkflowInput) {
  const folders: { key: HistoryFolder; label: string; folder: string; y: number }[] = [
    { key: 'in', label: 'Odebrane', folder: 'INBOX', y: 0 },
    { key: 'out', label: 'Wyslane', folder: input.sentFolder, y: 192 },
  ];
  if (input.spamFolder) folders.push({ key: 'spam', label: 'Spam', folder: input.spamFolder, y: 384 });
  const nodes: Record<string, unknown>[] = [];
  const connections: Record<string, unknown> = {};
  for (const f of folders) {
    const trigger = f.label;
    const mark = `Oznacz: ${f.label.toLowerCase()}`;
    nodes.push(
      {
        name: trigger,
        type: 'n8n-nodes-base.emailReadImap',
        typeVersion: 2.1,
        position: [0, f.y],
        parameters: {
          mailbox: f.folder,
          postProcessAction: 'nothing',
          format: 'resolved',
          dataPropertyAttachmentsPrefixName: 'attachment_',
          options: { customEmailConfig: JSON.stringify(['ALL', ['SINCE', imapSince(input.since[f.key] ?? input.since.in)]]), trackLastMessageId: true },
        },
        credentials: { imap: input.imapCredential },
      },
      {
        name: mark,
        type: 'n8n-nodes-base.set',
        typeVersion: 3.4,
        position: [224, f.y],
        parameters: {
          includeOtherFields: true,
          assignments: {
            assignments: [
              { id: 'mb', name: 'np_mailbox', value: input.mailbox, type: 'string' },
              { id: 'dir', name: 'np_direction', value: f.key === 'out' ? 'out' : 'in', type: 'string' },
              { id: 'fld', name: 'np_folder', value: f.key === 'spam' ? 'spam' : '', type: 'string' },
              { id: 'att', name: 'np_attachments', value: ATTACHMENTS, type: 'string' },
            ],
          },
          options: {},
        },
      },
    );
    connections[trigger] = { main: [[{ node: mark, type: 'main', index: 0 }]] };
    const targets = [{ node: 'Zapisz mail w bazie', type: 'main', index: 0 }];
    if (input.invoiceFilesWorkflowId) targets.push({ node: INVOICE_FILES, type: 'main', index: 0 });
    connections[mark] = { main: [targets] };
  }
  nodes.push(
    {
      name: 'Zapisz mail w bazie',
      type: 'n8n-nodes-base.postgres',
      typeVersion: 2.7,
      position: [448, input.spamFolder ? 192 : 96],
      parameters: { operation: 'executeQuery', query: INSERT_QUERY, options: { queryReplacement: INSERT_VALUES } },
      credentials: { postgres: input.dbCredential },
    },
    {
      name: 'Opis',
      type: 'n8n-nodes-base.stickyNote',
      typeVersion: 1,
      position: [-320, 0],
      parameters: {
        content:
          `## ${input.mailbox} -> raw.emails\nZałożony automatycznie przez Intranet (My profile), gdy pracownik podłączył skrzynkę. ` +
          'Nie edytuj ręcznie: odłączenie w Intranecie usuwa ten workflow i dane logowania. Maile nie są oznaczane jako przeczytane. ' +
          'Spam: w bazie filtr regułą przepuszcza do AI tylko maile wyglądające na zapytania lub oferty.',
        width: 260,
        height: 220,
        color: 7,
      },
    },
  );
  if (input.invoiceFilesWorkflowId) {
    nodes.push({
      name: INVOICE_FILES,
      type: 'n8n-nodes-base.executeWorkflow',
      typeVersion: 1.2,
      position: [448, input.spamFolder ? 384 : 288],
      onError: 'continueRegularOutput',
      parameters: {
        source: 'database',
        workflowId: { __rl: true, mode: 'id', value: input.invoiceFilesWorkflowId, cachedResultName: 'Central DB - Invoice files (PDF)' },
        mode: 'once',
        options: { waitForSubWorkflow: true },
      },
    });
  }
  return {
    name: workflowName(input.mailbox),
    nodes: nodes.map((node) => ({ id: globalThis.crypto.randomUUID(), ...node })),
    connections,
    settings: {
      executionOrder: 'v1',
      timezone: 'Europe/Warsaw',
      ...(input.errorWorkflowId ? { errorWorkflow: input.errorWorkflowId } : {}),
    },
  };
}

// --- history, read by the hub ---------------------------------------------------------------------------------------
// The IMAP trigger of n8n does not read a folder's history from the SINCE date (it starts with what arrives after it
// is switched on), so the hub reads the history itself when a mailbox is connected: Inbox first, then Sent, in
// batches that fit one request (then Spam, when the mailbox has one). The page keeps calling `POST …&action=history` with the password (kept only in the
// page's memory) and the cursor until `done`. Duplicates of what n8n already saved are skipped by the database.

/** Inbox, Sent or Spam. Spam is saved as received mail (direction 'in') with folder 'spam'. */
export type HistoryFolder = 'in' | 'out' | 'spam';

/** Where reading the history stopped: the folder and the last UID read in it. */
export interface HistoryCursor {
  folder: HistoryFolder;
  uid: number;
}

export interface HistoryProgress {
  done: boolean;
  /** E-mails new to the knowledge base in this request. */
  saved: number;
  /** E-mails read in this request (new and already saved). */
  read: number;
  cursor: HistoryCursor | null;
  /** Shared mailboxes only: invoice PDFs new to raw.email_files in this request. */
  files?: number;
}

/** The body of POST …&action=history. */
export function historyInput(body: unknown): { password: string; cursor: HistoryCursor | null } {
  const b = (body ?? {}) as { password?: unknown; cursor?: unknown };
  if (typeof b.password !== 'string' || !b.password || b.password.length > 256) throw new MailboxInputError('Enter the password of your mailbox.');
  const c = b.cursor as { folder?: unknown; uid?: unknown } | null | undefined;
  if (c == null) return { password: b.password, cursor: null };
  if ((c.folder !== 'in' && c.folder !== 'out' && c.folder !== 'spam') || typeof c.uid !== 'number' || !Number.isInteger(c.uid) || c.uid < 0) {
    throw new MailboxInputError('The history cursor is not valid.');
  }
  return { password: b.password, cursor: { folder: c.folder, uid: c.uid } };
}

/** The part of a message's structure the hub uses (as imapflow returns it). */
export interface BodyNode {
  part?: string;
  type?: string;
  size?: number;
  disposition?: string;
  dispositionParameters?: Record<string, string>;
  parameters?: Record<string, string>;
  childNodes?: BodyNode[];
}

const fileName = (n: BodyNode) => n.dispositionParameters?.filename ?? n.parameters?.name ?? null;
const isAttachment = (n: BodyNode) => n.disposition?.toLowerCase() === 'attachment' || (!!fileName(n) && !n.type?.startsWith('multipart/'));

function leaves(node: BodyNode): BodyNode[] {
  return node.childNodes?.length ? node.childNodes.flatMap(leaves) : [node];
}

/** The part to read as the body: the first text/plain that is not an attachment, otherwise the first text/html. */
export function pickBodyPart(root: BodyNode | undefined): { part: string; html: boolean } | null {
  if (!root) return null;
  const parts = leaves(root).filter((n) => !isAttachment(n));
  const plain = parts.find((n) => n.type?.toLowerCase() === 'text/plain');
  const html = parts.find((n) => n.type?.toLowerCase() === 'text/html');
  const chosen = plain ?? html;
  if (!chosen) return null;
  // A message that is not multipart has no part number: its body is part 1.
  return { part: chosen.part ?? '1', html: !plain };
}

/** Attachments as the n8n workflow lists them: name, type and size ("114 kB"), without the files. */
export function listAttachments(root: BodyNode | undefined): { name: string; type: string; size: string }[] {
  if (!root) return [];
  return leaves(root)
    .filter(isAttachment)
    .map((n) => ({
      name: fileName(n) ?? 'attachment',
      type: n.type?.toLowerCase() ?? 'application/octet-stream',
      // The size on the server is of the encoded part; base64 is a third larger than the file.
      size: `${Math.max(1, Math.round(((n.size ?? 0) * 0.75) / 1000))} kB`,
    }));
}

/** Every attachment of a message with its part number (to download it), name, type and encoded size. */
export function attachmentNodes(root: BodyNode | undefined): { part: string; name: string; type: string; encodedSize: number }[] {
  if (!root) return [];
  return leaves(root)
    .filter(isAttachment)
    // A message that is not multipart has no part number: the file is part 1.
    .map((n) => ({ part: n.part ?? '1', name: fileName(n) ?? 'attachment', type: n.type?.toLowerCase() ?? 'application/octet-stream', encodedSize: n.size ?? 0 }));
}

/** Plain text of an HTML body, the same way the n8n workflow does it. */
export function htmlToText(html: string): string {
  return html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

/** The first Message-ID of a References header (the thread), or null. */
export function firstReference(header: string | undefined): string | null {
  const match = header?.match(/<[^<>\s]+>/);
  return match ? match[0] : null;
}

export interface HistoryEmail {
  direction: 'in' | 'out';
  /** 'spam' for the Spam folder, otherwise null. */
  folder: 'spam' | null;
  messageId: string;
  inReplyTo: string | null;
  thread: string | null;
  from: string | null;
  to: string[];
  cc: string[];
  subject: string | null;
  body: string;
  attachments: { name: string; type: string; size: string }[];
  date: string | null;
}

interface Address {
  address?: string;
}

/** One e-mail as mailbox_api.save_emails expects it (the same fields the n8n workflow writes). */
export function historyEmail(
  mailbox: string,
  folderKey: HistoryFolder,
  message: {
    envelope?: { messageId?: string; inReplyTo?: string; subject?: string; date?: Date | string; from?: Address[]; to?: Address[]; cc?: Address[] };
    internalDate?: Date | string;
    references?: string;
    bodyStructure?: BodyNode;
  },
  body: { text: string; html: boolean } | null,
): HistoryEmail {
  const e = message.envelope ?? {};
  const date = e.date && !Number.isNaN(new Date(e.date).getTime()) ? new Date(e.date) : message.internalDate ? new Date(message.internalDate) : null;
  const dateIso = date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
  const messageId = e.messageId || `${mailbox}:${dateIso ?? ''}:${e.subject ?? ''}`;
  const addresses = (list?: Address[]) => (list ?? []).map((a) => a.address).filter((a): a is string => !!a);
  const text = body ? (body.html ? htmlToText(body.text) : body.text) : '';
  return {
    direction: folderKey === 'out' ? 'out' : 'in',
    folder: folderKey === 'spam' ? 'spam' : null,
    messageId,
    inReplyTo: e.inReplyTo || null,
    thread: firstReference(message.references) ?? (e.inReplyTo || null) ?? messageId,
    from: addresses(e.from)[0] ?? null,
    to: addresses(e.to),
    cc: addresses(e.cc),
    subject: e.subject || null,
    body: text.slice(0, 100_000),
    attachments: listAttachments(message.bodyStructure),
    date: dateIso,
  };
}

// --- shared mailboxes, read by an administrator ----------------------------------------------------------------------
// office@, sales@ and logistics@ are collected by an n8n workflow added by hand (no person owns them), so their history
// is read once by an administrator: My profile → Team mailboxes → Read history, with the mailbox password (kept only
// in the page's memory) and the first day. The same batches as readHistory; invoice PDFs found in it are saved to
// raw.email_files too, but not forwarded to invoices@ (db/central/mailbox_shared_history.sql).
//
//   POST /api/people?resource=mailbox&action=shared-history  body { mailbox, password, since, cursor }
//        → { mailbox, history: HistoryProgress } (administrators), until history.done

export interface SharedHistoryInput {
  mailbox: string;
  password: string;
  /** The first day to read, YYYY-MM-DD. */
  since: string;
  cursor: HistoryCursor | null;
}

/** How far back a shared mailbox can be read in one go. */
export const SHARED_HISTORY_MAX_DAYS = 730;

/** The body of POST …&action=shared-history. */
export function sharedHistoryInput(body: unknown, domains: readonly string[], now = new Date()): SharedHistoryInput {
  const b = (body ?? {}) as { mailbox?: unknown; since?: unknown };
  const mailbox = typeof b.mailbox === 'string' ? b.mailbox.trim().toLowerCase() : '';
  if (!isCompanyMailbox(mailbox, domains)) throw new MailboxInputError('Choose a shared company mailbox.');
  const since = typeof b.since === 'string' ? b.since : '';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(since) ? new Date(`${since}T00:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== since) throw new MailboxInputError('Enter the first day as a date.');
  if (day.getTime() > now.getTime()) throw new MailboxInputError('The first day cannot be in the future.');
  if (now.getTime() - day.getTime() > SHARED_HISTORY_MAX_DAYS * 86_400_000) throw new MailboxInputError('The first day can be at most two years back.');
  const { password, cursor } = historyInput(body);
  return { mailbox, password, since, cursor };
}

// The same rules as the n8n sub-workflow "Central DB - Invoice files (PDF)": a PDF is an invoice when its name, the
// subject or the text says so.
const INVOICE_SUBJECT = /(faktur|invoice|rechnung|factur|\bfv\b|pro ?forma|korekt|credit ?note|receipt|rachun|paragon|nota ksi)/i;
const INVOICE_NAME = /(faktur|invoice|rechnung|factur|\bfv|proforma|pro_forma|korekt|credit|receipt|rachun|paragon|^iv_|^inv[_\- ]?\d)/i;
const INVOICE_TEXT = /(attached|attachment|enclosed|w za[łl][aą]czniku|za[łl][aą]czam|anbei|in allegato|ci-joint)[^.]{0,80}(invoice|faktur|rechnung|fattura|facture)/i;
/** Invoice files bigger than this are left out (the size on the server is of the encoded part). */
export const INVOICE_MAX_BYTES = 10 * 1024 * 1024;

export interface InvoicePart {
  part: string;
  fileName: string;
  mimeType: string;
  reason: string;
}

/** The PDF attachments of a message that look like invoices, to be downloaded and saved. */
export function invoiceParts(root: BodyNode | undefined, subject: string | null, text: string): InvoicePart[] {
  if (!root) return [];
  const bySubject = INVOICE_SUBJECT.test(subject ?? '');
  const byText = INVOICE_TEXT.test(text.slice(0, 5000));
  return leaves(root)
    .filter(isAttachment)
    .flatMap((n) => {
      const name = fileName(n) ?? 'attachment';
      const pdf = n.type?.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(name);
      if (!pdf || (n.size ?? 0) * 0.75 > INVOICE_MAX_BYTES) return [];
      const byName = INVOICE_NAME.test(name);
      if (!byName && !bySubject && !byText) return [];
      const reason = [byName && 'nazwa pliku', bySubject && 'temat', byText && 'treść'].filter(Boolean).join(', ');
      // A message that is not multipart has no part number: the file is part 1.
      return [{ part: n.part ?? '1', fileName: name, mimeType: 'application/pdf', reason }];
    });
}
