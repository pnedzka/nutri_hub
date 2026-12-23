import { useToast } from '../../lib/toast';

/** Copies the address that opens the card on the board (/purchase?card=BID-0587). */
export function useCopyCardLink(ticket: string) {
  const toast = useToast();
  const url = `${window.location.origin}/purchase?card=${ticket}`;
  return async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied', url);
    } catch {
      toast.error('Could not copy', url);
    }
  };
}
