import { api } from '../../lib/api';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { toPolish } from '../../../shared/polish.ts';

export const ONBOARDING_API = '/api/people?resource=onboarding';
export const post = <T = unknown>(body: Record<string, unknown>) => api<T>(ONBOARDING_API, { method: 'POST', body });

/** What went wrong, in Polish (the general messages of the Intranet are in English). */
export const problemOf = (error: unknown) => toPolish((error as Error).message);

/** Today in Poland, YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });

/** Asks, then deletes a new person's list, from the list of people or from inside; true when it is gone. */
export function useDeleteOnboarding() {
  const toast = useToast();
  return async ({ id, fullName }: { id: string; fullName: string }): Promise<boolean> => {
    if (!(await askConfirm(`Usunąć wdrożenie: ${fullName}?\n\nLista i jej historia znikną. Zarezerwowany sprzęt będzie znowu wolny, a konto i wydany sprzęt zostaną.`, { confirmLabel: 'Usuń', cancelLabel: 'Anuluj', danger: true }))) return false;
    try {
      await post({ action: 'remove', id });
      toast.success('Wdrożenie usunięte');
      return true;
    } catch (e) {
      toast.error('Nie usunięto', problemOf(e));
      return false;
    }
  };
}
