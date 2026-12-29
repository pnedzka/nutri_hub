import type { EmployeeDocument } from '../../../shared/employeeFiles.ts';
import { api } from '../../lib/api';

export const FILES_API = '/api/people?resource=employee-files';
export const post = <T = unknown>(body: Record<string, unknown>) => api<T>(FILES_API, { method: 'POST', body });

/** Storage sends the file as an attachment with its own name, so the page stays. */
export async function downloadDocument(document: Pick<EmployeeDocument, 'id'>): Promise<void> {
  const { url } = await api<{ url: string }>(`${FILES_API}&view=file&id=${document.id}`);
  window.location.assign(url);
}
