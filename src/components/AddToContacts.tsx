import { useState } from 'react';
import { BookUser, UserRoundPlus } from 'lucide-react';
import { api } from '../lib/api';
import { useToastStore } from '../lib/toast';
import { Button } from './Button';

// Colleagues in the phone's contacts (Paweł 28.12.2026). The server makes a .vcf file from the current profiles
// (api/_lib/contacts.ts): an iPhone opens it as a new contact, a computer downloads it and Contacts opens it.

/** Opens the contact file of a person, or of everyone in Team without `personId`. */
function useContactFile(personId?: string) {
  const [busy, setBusy] = useState(false);
  const addToast = useToastStore((s) => s.addToast);
  const open = async () => {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>('/api/people?resource=contacts', { method: 'POST', body: personId ? { id: personId } : {} });
      window.location.assign(url);
      addToast({ type: 'success', title: personId ? 'Contact ready' : 'Contacts ready', message: 'If your device saved a .vcf file, open it to add it to your contacts.' });
    } catch (e) {
      addToast({ type: 'error', title: 'Could not open the contact file', message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return { busy, open };
}

/** "Add to contacts": one person, on their card and in the notification that they joined. */
export function AddToContacts({ personId, className = '' }: { personId: string; className?: string }) {
  const { busy, open } = useContactFile(personId);
  return (
    <Button variant="secondary" size="sm" className={`pointer-coarse:min-h-11 ${className}`} isLoading={busy} onClick={() => void open()}>
      {!busy && <UserRoundPlus size={16} />} Add to contacts
    </Button>
  );
}

/** "Download all contacts": everyone in Team in one file. */
export function DownloadContacts() {
  const { busy, open } = useContactFile();
  return (
    <Button variant="secondary" isLoading={busy} onClick={() => void open()}>
      {!busy && <BookUser size={16} />} Download all contacts
    </Button>
  );
}
