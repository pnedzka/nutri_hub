import { createContext, useContext } from 'react';

export interface TeamFiles {
  /** What each person's file lacks; people with everything are not here. */
  gaps: ReadonlyMap<string, { name: string; text: string }>;
  /** Opens the window with the person's documents. */
  open: (person: { id: string; name: string }) => void;
}

export const TeamFilesContext = createContext<TeamFiles | null>(null);
/** For the cards in Team; null without "Employee files". */
export const useTeamFiles = () => useContext(TeamFilesContext);
