import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Copy } from 'lucide-react';
import { chipClass } from '../lib/chip';
import { ACCENT_PRESETS, TEMPLATES, buildSignatureDocument } from '../../shared/emailSignature.ts';
import {
  SWITCHES,
  SWITCH_LABELS,
  TEXT_FIELDS,
  TEXT_LABELS,
  buildSignature,
  profileValue,
  signatureData,
  type SignatureChoices,
  type SignaturePerson,
} from '../../shared/signatureProfile.ts';
import { useLang } from '../lib/lang';
import { useToast } from '../lib/toast';
import { Button } from './Button';

/** The signature as a mail client shows it, in a frame so the Intranet's styles do not touch it. */
export function SignaturePreview({ html, title }: { html: string; title?: string }) {
  const { tr } = useLang();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(220);
  // A signature wider than the frame (a phone) is shown smaller, so nothing is cut off (S10, 23.12.2026).
  const fit = useCallback(() => {
    const body = frame.current?.contentDocument?.body;
    const width = frame.current?.clientWidth;
    if (!body || !width) return;
    body.style.zoom = '1';
    const needed = body.scrollWidth;
    if (needed > width) body.style.zoom = String(width / needed);
    setHeight(Math.min(600, Math.ceil(body.getBoundingClientRect().height) + 8));
  }, []);
  useEffect(() => {
    if (!frame.current) return;
    let width = frame.current.clientWidth;
    const resize = new ResizeObserver(([entry]) => {
      if (Math.abs(entry.contentRect.width - width) < 1) return;
      width = entry.contentRect.width;
      fit();
    });
    resize.observe(frame.current);
    return () => resize.disconnect();
  }, [fit]);
  return (
    <iframe
      ref={frame}
      title={title ?? tr('Signature preview')}
      data-testid="signature-preview"
      srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;background:#fff;">${html}</body></html>`}
      sandbox="allow-same-origin allow-popups"
      className="w-full rounded-lg border border-gray-200 bg-white"
      style={{ height }}
      onLoad={fit}
    />
  );
}

async function copyRichText(html: string, text: string) {
  if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
    await navigator.clipboard.write([
      new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) }),
    ]);
  } else {
    await navigator.clipboard.writeText(text);
  }
}

interface Props {
  person: SignaturePerson;
  choices: SignatureChoices;
  onChange: (choices: SignatureChoices) => void;
  /** Offer copying the signature into a mail client (not in Add user: the account does not exist yet). */
  copy?: boolean;
}

/**
 * The e-mail signature of one account with its corrections (owner's decision of 21.12.2026): the look of
 * shared/emailSignature.ts, filled from the profile; the layout, colour and switches, and any field corrected by hand.
 * Used in Add user, User management → Edit and My profile.
 */
export function SignatureEditor({ person, choices, onChange, copy = false }: Props) {
  const { tr, trAny } = useLang();
  const toast = useToast();
  const [details, setDetails] = useState(TEXT_FIELDS.some((f) => choices[f] !== undefined));
  const built = useMemo(() => buildSignature(person, choices), [person, choices]);
  const data = signatureData(person, choices);
  const set = (patch: SignatureChoices) => onChange({ ...choices, ...patch });
  const corrected = TEXT_FIELDS.filter((f) => choices[f] !== undefined);

  return (
    <div className="space-y-4" data-testid="signature-editor">
      <SignaturePreview html={built.html} />

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">{tr('Layout')}</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={tr('Signature layout')}>
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={data.template === t.id}
              onClick={() => set({ template: t.id })}
              className={chipClass(data.template === t.id)}
            >
              {tr(({ modern: 'Modern', minimal: 'Minimal', banner: 'Banner' } as const)[t.id])}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">{tr('Colour')}</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={tr('Signature colour')}>
          {ACCENT_PRESETS.map((a) => (
            <button
              key={a.value}
              type="button"
              role="radio"
              aria-checked={data.accent.toUpperCase() === a.value.toUpperCase()}
              aria-label={trAny({ '#A50029': 'Burgundy', '#CC1F1F': 'Red', '#111827': 'Graphite', '#2F7D4F': 'Green' }[a.value] ?? a.value)}
              onClick={() => set({ accent: a.value })}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 pointer-coarse:h-11 pointer-coarse:w-11"
              style={{ background: a.value }}
            >
              {data.accent.toUpperCase() === a.value.toUpperCase() && <Check size={14} className="text-white" />}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {SWITCHES.map((key) => {
          const on = key === 'showPhoto' ? choices.showPhoto !== false : Boolean(data[key]);
          const disabled = key === 'showPhoto' && !person.photoUrl;
          return (
            <label key={key} className={`flex items-center gap-2 text-sm pointer-coarse:min-h-11 ${disabled ? 'text-gray-400' : 'text-gray-700'}`}>
              <input type="checkbox" checked={on && !disabled} disabled={disabled} onChange={(e) => set({ [key]: e.target.checked })} className="h-4 w-4 accent-[#CC1F1F]" />
              {trAny(SWITCH_LABELS[key])}
              {disabled && <span className="text-xs">{tr('(no photo in the profile)')}</span>}
            </label>
          );
        })}
      </div>

      <div className="rounded-lg border border-gray-100">
        <button type="button" onClick={() => setDetails((d) => !d)} aria-expanded={details} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm font-medium text-gray-700">
          <span>
            {corrected.length ? tr('Correct the details ({n} corrected)', { n: corrected.length }) : tr('Correct the details')}
            <span className="block text-xs font-normal text-gray-500">{tr('They come from the profile. A corrected field stays as typed here.')}</span>
          </span>
          <ChevronDown size={16} className={`shrink-0 transition-transform ${details ? 'rotate-180' : ''}`} />
        </button>
        {details && (
          <div className="grid grid-cols-1 gap-3 border-t border-gray-100 p-3 sm:grid-cols-2">
            {TEXT_FIELDS.map((key) => (
              <div key={key} className="space-y-1">
                <label htmlFor={`signature-${key}`} className="text-xs font-semibold uppercase tracking-wider text-gray-500">{trAny(TEXT_LABELS[key])}</label>
                <div className="flex gap-2">
                  <input
                    id={`signature-${key}`}
                    value={choices[key] ?? profileValue(person, key)}
                    onChange={(e) => set({ [key]: e.target.value })}
                    className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm pointer-coarse:text-base"
                  />
                  {choices[key] !== undefined && (
                    <button
                      type="button"
                      className="shrink-0 text-xs link"
                      onClick={() => {
                        const next = { ...choices };
                        delete next[key];
                        onChange(next);
                      }}
                    >
                      {tr('From profile')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {copy && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              copyRichText(built.html, built.text).then(
                () => toast.success(tr('Signature copied'), tr('Paste it into the signature settings of your e-mail program.')),
                () => toast.error(tr('Could not copy'), tr('Download the file instead.')),
              )
            }
          >
            <Copy size={14} /> {tr('Copy signature')}
          </Button>
          <a
            className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            download="email-signature-nutri-partners.htm"
            href={`data:text/html;charset=utf-8,${encodeURIComponent(buildSignatureDocument(data))}`}
          >
            {tr('Download for Outlook')}
          </a>
        </div>
      )}
    </div>
  );
}
