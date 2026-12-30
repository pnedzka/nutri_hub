import type { ReactNode } from 'react';
import { Hourglass } from 'lucide-react';

/** The flag of a result whose invoices still wait for their costs (Paweł 30.12.2026): information, not an error. */
export function MissingCostsNote({ text, children }: { text: string | null; children?: ReactNode }) {
  if (!text) return null;
  return (
    <p role="note" aria-label="Costs not added yet" className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <Hourglass size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">
        {text}
        {children}
      </span>
    </p>
  );
}
