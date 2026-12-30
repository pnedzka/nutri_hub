import { createContext, useContext } from 'react';
import { RECRUITMENT_API, type RecruitmentSetup } from '../../../shared/recruitment.ts';
import { api } from '../../lib/api';
import { uploadTo } from '../contracts/common';

export { RECRUITMENT_API };

/** The module's setup (positions, settings, who may manage), shared by the screens; `reload` reads it again. */
export const SetupContext = createContext<{ setup: RecruitmentSetup; reload: () => void } | null>(null);
export function useSetup() {
  const value = useContext(SetupContext);
  if (!value) throw new Error('Recruitment setup is missing');
  return value;
}

/** What the list hands to a card in the browser's history: the cards in the order shown, and the list's address. */
export interface ListState {
  ids: string[];
  search: string;
}

export const post = <T,>(body: Record<string, unknown>) => api<T>(RECRUITMENT_API, { method: 'POST', body });

/** Uploads files of a candidate one by one (one-time links to storage) and registers them. */
export async function uploadFiles(id: string, files: File[]): Promise<void> {
  for (const file of files) {
    const link = await post<{ path: string; signedUrl: string }>({ action: 'uploadUrl', id, fileName: file.name, size: file.size });
    await uploadTo(link.signedUrl, file);
    await post({ action: 'addFile', id, path: link.path, fileName: file.name, size: file.size });
  }
}
