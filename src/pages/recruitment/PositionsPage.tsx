import { useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { EmptyState } from '../../components/States';
import { useToast } from '../../lib/toast';
import { shortDate } from '../contracts/common';
import { Section } from '../contracts/ui';
import type { Position } from '../../../shared/recruitment';
import { post, useSetup } from './common';

/** Open and closed positions; Recruitment administration adds, renames, closes and reopens them. */
export function PositionsPage() {
  const { setup, reload } = useSetup();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState('');
  const admin = setup.me.isAdmin;

  async function save(body: Record<string, unknown>, label: string) {
    setBusy(label);
    try {
      await post({ action: 'position.save', ...body });
      reload();
      return true;
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
      return false;
    } finally {
      setBusy('');
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (await save({ title }, 'add')) setTitle('');
  }

  return (
    <div className="space-y-4">
      {admin && (
        <Section title="New position">
          <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Input label="Title" placeholder="e.g. Junior Trader" value={title} onChange={(e) => setTitle(e.target.value)} className="text-base sm:text-sm" />
            </div>
            <Button type="submit" isLoading={busy === 'add'} disabled={!title.trim()} className="min-h-11">
              Open position
            </Button>
          </form>
          <p className="mt-2 text-xs text-gray-500">AI assigns new applications to an open position when they clearly match it. Closing a position starts the time to delete its candidates' data.</p>
        </Section>
      )}
      {!setup.positions.length ? (
        <EmptyState card>No positions yet. Applications without a position are spontaneous applications.</EmptyState>
      ) : (
        <ul className="bg-white rounded-xl shadow-sm border border-gray-100 divide-y divide-gray-100">
          {setup.positions.map((p) => (
            <PositionRow key={p.id} position={p} admin={admin} busy={busy} save={save} />
          ))}
        </ul>
      )}
    </div>
  );
}

interface RowProps {
  position: Position;
  admin: boolean;
  /** The label of the save in progress ('' when none). */
  busy: string;
  save: (body: Record<string, unknown>, label: string) => Promise<boolean>;
}

function PositionRow({ position: p, admin, busy, save }: RowProps) {
  /** The title being edited; null when the row only shows it. */
  const [draft, setDraft] = useState<string | null>(null);
  const title = draft?.trim() ?? '';

  async function rename(event: FormEvent) {
    event.preventDefault();
    // Without `open` the server leaves the closing date alone, so the time to delete the candidates' data does not move.
    if (title === p.title || (await save({ id: p.id, title }, `rename:${p.id}`))) setDraft(null);
  }

  if (draft !== null)
    return (
      <li className="px-4 sm:px-6 py-3">
        <form onSubmit={rename} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1 min-w-0">
            <Input
              id={`position-${p.id}`}
              label="Position title"
              value={draft}
              maxLength={120}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
              className="text-base sm:text-sm"
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" isLoading={busy === `rename:${p.id}`} disabled={!title} className="min-h-11">
              Save
            </Button>
            <Button type="button" variant="secondary" onClick={() => setDraft(null)} className="min-h-11">
              Cancel
            </Button>
          </div>
        </form>
        <p className="mt-2 text-xs text-gray-500">Candidates stay assigned to this position.</p>
      </li>
    );

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3">
      <div className="min-w-0">
        <p className={`font-medium [overflow-wrap:anywhere] ${p.open ? 'text-gray-900' : 'text-gray-500'}`}>{p.title}</p>
        <p className="text-xs text-gray-500">
          {p.candidates} candidate{p.candidates === 1 ? '' : 's'} · {p.open ? `open since ${shortDate(p.createdAt)}` : `closed ${shortDate(p.closedAt ?? '')}`}
        </p>
      </div>
      {admin && (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" aria-label={`Edit ${p.title}`} onClick={() => setDraft(p.title)}>
            Edit
          </Button>
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" isLoading={busy === p.id} onClick={() => save({ id: p.id, title: p.title, open: !p.open }, p.id)}>
            {p.open ? 'Close' : 'Reopen'}
          </Button>
        </div>
      )}
    </li>
  );
}
