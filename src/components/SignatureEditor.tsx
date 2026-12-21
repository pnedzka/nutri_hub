import { useMemo, useState } from 'react';
import { Check, ChevronDown, Copy } from 'lucide-react';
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
import { useToast } from '../lib/toast';
import { Button } from './Button';

/** The signature as a mail client shows it, in a frame so the Intranet's styles do not touch it. */
export function SignaturePreview({ html, title = 'Signature preview' }: { html: string; title?: string }) {
  const [height, setHeight] = useState(220);
  return (
    <iframe
      title={title}
      data-testid="signature-preview"
      srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;background:#fff;">${html}</body></html>`}
      sandbox="allow-same-origin allow-popups"
      className="w-full rounded-lg border border-gray-200 bg-white"
      style={{ height }}
      onLoad={(e) => {
        const doc = e.currentTarget.contentDocument;
        if (doc?.body) setHeight(Math.min(600, doc.body.scrollHeight + 8));
      }}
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
 * The e-mail signature of one account with its corrections (owner's decision of 21.12.2026): the generator's look
 * (shared/emailSignature.ts), filled from the profile; the layout, colour and switches, and any field corrected by hand.
 * Used in Add user, User management → Edit and My profile.
 */
export function SignatureEditor({ person, choices, onChange, copy = false }: Props) {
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
        <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Layout</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Signature layout">
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={data.template === t.id}
              onClick={() => set({ template: t.id })}
              className={`rounded-lg border px-3 py-1.5 text-sm ${data.template === t.id ? 'border-[#CC1F1F] bg-red-50 text-[#CC1F1F]' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}
            >
              {{ modern: 'Modern', minimal: 'Minimal', banner: 'Banner' }[t.id]}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Colour</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Signature colour">
          {ACCENT_PRESETS.map((a) => (
            <button
              key={a.value}
              type="button"
              role="radio"
              aria-checked={data.accent.toUpperCase() === a.value.toUpperCase()}
              aria-label={{ '#A50029': 'Burgundy', '#CC1F1F': 'Red', '#111827': 'Graphite', '#2F7D4F': 'Green' }[a.value] ?? a.value}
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
            <label key={key} className={`flex items-center gap-2 text-sm ${disabled ? 'text-gray-400' : 'text-gray-700'}`}>
              <input type="checkbox" checked={on && !disabled} disabled={disabled} onChange={(e) => set({ [key]: e.target.checked })} className="h-4 w-4 accent-[#CC1F1F]" />
              {SWITCH_LABELS[key]}
              {disabled && <span className="text-xs">(no photo in the profile)</span>}
            </label>
          );
        })}
      </div>

      <div className="rounded-lg border border-gray-100">
        <button type="button" onClick={() => setDetails((d) => !d)} aria-expanded={details} className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium text-gray-700">
          <span>
            Correct the details{corrected.length ? ` (${corrected.length} corrected)` : ''}
            <span className="block text-xs font-normal text-gray-500">They come from the profile. A corrected field stays as typed here.</span>
          </span>
          <ChevronDown size={16} className={`transition-transform ${details ? 'rotate-180' : ''}`} />
        </button>
        {details && (
          <div className="grid grid-cols-1 gap-3 border-t border-gray-100 p-3 sm:grid-cols-2">
            {TEXT_FIELDS.map((key) => (
              <div key={key} className="space-y-1">
                <label htmlFor={`signature-${key}`} className="text-xs font-semibold uppercase tracking-wider text-gray-500">{TEXT_LABELS[key]}</label>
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
                      className="shrink-0 text-xs text-[#CC1F1F] hover:underline"
                      onClick={() => {
                        const next = { ...choices };
                        delete next[key];
                        onChange(next);
                      }}
                    >
                      From profile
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
                () => toast.success('Signature copied', 'Paste it into the signature settings of your e-mail program.'),
                () => toast.error('Could not copy', 'Download the file instead.'),
              )
            }
          >
            <Copy size={14} /> Copy signature
          </Button>
          <a
            className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            download="email-signature-nutri-partners.htm"
            href={`data:text/html;charset=utf-8,${encodeURIComponent(buildSignatureDocument(data))}`}
          >
            Download for Outlook
          </a>
        </div>
      )}
    </div>
  );
}
