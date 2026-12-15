import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { BidRefresh, PurchaseAction } from '../../../shared/purchaseApi.ts';
import { Button } from '../../components/Button';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useToast } from '../../lib/toast';
import { PURCHASE_API } from './format';

/**
 * "Check Apex Bid now": reads Apex Bid right now instead of waiting for the next scheduled run (about ten seconds),
 * then shows the cards again. On the board and on the list.
 */
export function CheckApexBid({ onChecked, compact = false }: { onChecked: () => void; compact?: boolean }) {
  const toast = useToast();
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<BidRefresh | null>(null);
  const checkApex = async () => {
    setChecking(true);
    try {
      const { result } = await api<{ result: BidRefresh }>(PURCHASE_API, { method: 'POST', body: { action: 'refreshBids' } satisfies PurchaseAction });
      setChecked(result);
      if (result.recent) toast.success('Apex Bid checked a moment ago', 'The cards are up to date.');
      else toast.success('Apex Bid checked', result.new > 0 ? `${result.new} new BID BUY ${result.new === 1 ? 'card' : 'cards'}.` : 'No new BID BUY.');
      onChecked();
    } catch (e) {
      toast.error('Apex Bid not checked', (e as Error).message);
    }
    setChecking(false);
  };
  const note = checking
    ? 'Reading BID BUY and offers from Apex Bid, about ten seconds…'
    : checked
      ? `Checked ${formatDateTime(checked.checkedAt)}.`
      : 'Apex Bid is read every 10 minutes on weekdays from 9:00 to 16:00, otherwise every hour (weekends once, at 18:00). Check now if you expect a new BID BUY.';
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" isLoading={checking} onClick={() => void checkApex()} title={compact ? note : undefined}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        Check Apex Bid now
      </Button>
      {!compact && (
        <p className="text-xs text-gray-500" aria-live="polite">
          {note}
        </p>
      )}
      {compact && (
        <span className="sr-only" aria-live="polite">
          {checking ? note : ''}
        </span>
      )}
    </div>
  );
}
