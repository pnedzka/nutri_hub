// Regulatory status of a product (novel food, 11.12.2026): the badge and the warnings used by Contracts, Purchase
// Manager and the Regulatory status page. Labels and rules: shared/regulatory.ts.

import { AlertTriangle, CheckCircle2, HelpCircle, ShieldAlert } from 'lucide-react';
import { badge, reasons, type ProductRegulatory, type Tone } from '../../shared/regulatory.ts';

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
