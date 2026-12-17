// Regulatory status of a product (novel food, 11.12.2026): the badge and the warnings used by Contracts, Purchase
// Manager and the Regulatory status page. Labels and rules: shared/regulatory.ts.

import { AlertTriangle, CheckCircle2, Copy, HelpCircle, ShieldAlert } from 'lucide-react';
import { useToast } from '../lib/toast';
import { badge, reasons, supplierQuestions, type ProductRegulatory, type Tone } from '../../shared/regulatory.ts';

const TONES: Record<Tone, string> = {
  red: 'border-red-200 bg-red-50 text-red-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  green: 'border-green-200 bg-green-50 text-green-700',
  gray: 'border-gray-200 bg-gray-50 text-gray-600',
};

const ICONS: Record<Tone, typeof ShieldAlert> = { red: ShieldAlert, amber: AlertTriangle, green: CheckCircle2, gray: HelpCircle };

/** A badge with a label and tone of its own (the Check tab headline). */
export function RegulatoryPill({ label, tone, className = '' }: { label: string; tone: Tone; className?: string }) {
  const Icon = ICONS[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONES[tone]} ${className}`}>
      <Icon size={12} aria-hidden /> {label}
    </span>
  );
}

export function RegulatoryBadge({ status, className = '' }: { status: Pick<ProductRegulatory, 'status' | 'items'>; className?: string }) {
  const { label, tone } = badge(status);
  const Icon = ICONS[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONES[tone]} ${className}`}>
      <Icon size={12} aria-hidden /> {label}
    </span>
  );
}

/** The sentences under a warning: why the product is restricted. */
export function RegulatoryReasons({ status }: { status: ProductRegulatory }) {
  const lines = reasons(status);
  if (!lines.length && !status.note) return null;
  return (
    <ul className="mt-1 space-y-0.5">
      {lines.slice(0, 3).map((l) => (
        <li key={l}>{l}</li>
      ))}
      {!lines.length && status.note && <li>{status.note}</li>}
    </ul>
  );
}

/** "Ask the supplier": Claude's questions with one button that copies them for an e-mail (17.12.2026). */
export function SupplierQuestions({ questions, about }: { questions: readonly string[]; about?: string }) {
  const toast = useToast();
  if (!questions.length) return null;
  const text = supplierQuestions(questions, about);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Questions copied', 'Paste them into your e-mail to the supplier.');
    } catch {
      toast.error('Could not copy', text);
    }
  };
  return (
    <div className="text-sm" data-testid="supplier-questions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-gray-900">Ask the supplier</p>
        <button type="button" onClick={() => void copy()}
          className="inline-flex min-h-11 sm:min-h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900">
          <Copy size={13} aria-hidden /> Copy questions
        </button>
      </div>
      <ul className="list-disc pl-5 text-gray-700">
        {questions.map((q) => (
          <li key={q}>{q}</li>
        ))}
      </ul>
    </div>
  );
}
