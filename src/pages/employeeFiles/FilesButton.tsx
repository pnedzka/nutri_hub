import { FolderLock } from 'lucide-react';
import { Button } from '../../components/Button';
import { useTeamFiles } from './teamFiles';

/** "Files" on a person's card in Team (Paweł 29.12.2026): their documents, only for people with "Employee files". */
export function FilesButton({ personId, name }: { personId: string; name: string }) {
  const files = useTeamFiles();
  if (!files) return null;
  return <Button variant="secondary" size="sm" className="pointer-coarse:min-h-11" aria-label={`Files of ${name}`} onClick={() => files.open({ id: personId, name })}><FolderLock size={16} /> Files</Button>;
}
