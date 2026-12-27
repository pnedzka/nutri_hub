import { api } from '../../lib/api';

export const ONBOARDING_API = '/api/people?resource=onboarding';
export const post = <T = unknown>(body: Record<string, unknown>) => api<T>(ONBOARDING_API, { method: 'POST', body });

/** Today in Poland, YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
