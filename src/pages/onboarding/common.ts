import { api } from '../../lib/api';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';

export const ONBOARDING_API = '/api/people?resource=onboarding';
export const post = <T = unknown>(body: Record<string, unknown>) => api<T>(ONBOARDING_API, { method: 'POST', body });

/** Today in Poland, YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });

/** Asks, then deletes a new person's list, from the list of people or from inside; true when it is gone. */
export function useDeleteOnboarding() {
  const toast = useToast();
  return async ({ id, fullName }: { id: string; fullName: string }): Promise<boolean> => {
    if (!(await askConfirm(`Delete the onboarding of ${fullName}?\n\nThe list and its history disappear. Reserved equipment becomes free again; the account and handed over equipment stay.`))) return false;
    try {
      await post({ action: 'remove', id });
      toast.success('Onboarding deleted');
      return true;
    } catch (e) {
      toast.error('Not deleted', (e as Error).message);
      return false;
    }
  };
}
