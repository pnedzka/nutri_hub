import { useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { canPreview, type EmployeeDocument } from '../../../shared/employeeFiles.ts';
import { Button } from '../../components/Button';
import { useToast } from '../../lib/toast';
import { downloadDocument, viewDocument } from './common';

/** "View" (a PDF or a photo, in a new tab, nothing is saved) and "Download" of one document. Both go to the history. */
export function DocumentButtons({ document }: { document: EmployeeDocument }) {
  const [busy, setBusy] = useState<'view' | 'download' | null>(null);
  const toast = useToast();
  const run = async (what: 'view' | 'download') => {
    setBusy(what);
    try {
      await (what === 'view' ? viewDocument : downloadDocument)(document);
    } catch (e) {
      toast.error(what === 'view' ? 'The file was not opened' : 'The file was not downloaded', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex shrink-0 gap-2">
      {canPreview(document.fileName) && (
        <Button variant="secondary" size="sm" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" aria-label={`View ${document.fileName}`} title="View" isLoading={busy === 'view'} disabled={busy !== null} onClick={() => void run('view')}>
          {busy !== 'view' && <Eye size={16} />}
        </Button>
      )}
      <Button variant="secondary" size="sm" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11" aria-label={`Download ${document.fileName}`} title="Download" isLoading={busy === 'download'} disabled={busy !== null} onClick={() => void run('download')}>
        {busy !== 'download' && <Download size={16} />}
      </Button>
    </div>
  );
}
