import type { EmployeeDocument } from '../../../shared/employeeFiles.ts';
import { api } from '../../lib/api';

export const FILES_API = '/api/people?resource=employee-files';
/** The tab of Team, above a person's file and the required documents. */
export const FILES_CRUMB = { to: '/team/files', label: 'Employee files' };
export const post = <T = unknown>(body: Record<string, unknown>) => api<T>(FILES_API, { method: 'POST', body });

/** Shows the file in a new tab. The tab opens at once, on the click: later the browser would block it. */
export async function viewDocument(document: Pick<EmployeeDocument, 'id'>): Promise<void> {
  const tab = window.open('', '_blank');
  if (!tab) throw new Error('Your browser blocked the new tab. Allow pop-ups for the Intranet or download the file.');
  tab.opener = null;
  try {
    const { url } = await api<{ url: string }>(`${FILES_API}&view=file&show=1&id=${document.id}`);
    tab.location.replace(url);
  } catch (e) {
    tab.close();
    throw e;
  }
}

/** Storage sends the file as an attachment with its own name, so the page stays. */
export async function downloadDocument(document: Pick<EmployeeDocument, 'id'>): Promise<void> {
  const { url } = await api<{ url: string }>(`${FILES_API}&view=file&id=${document.id}`);
  window.location.assign(url);
}
