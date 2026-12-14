import { useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { EmptyState } from '../../components/States';
import { useToast } from '../../lib/toast';
import { shortDate } from '../contracts/common';
import { Section } from '../contracts/ui';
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
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3">
              <div className="min-w-0">
                <p className={`font-medium ${p.open ? 'text-gray-900' : 'text-gray-500'}`}>{p.title}</p>
                <p className="text-xs text-gray-500">
                  {p.candidates} candidate{p.candidates === 1 ? '' : 's'} · {p.open ? `open since ${shortDate(p.createdAt)}` : `closed ${shortDate(p.closedAt ?? '')}`}
                </p>
              </div>
              {admin && (
                <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" isLoading={busy === p.id} onClick={() => save({ id: p.id, title: p.title, open: !p.open }, p.id)}>
                  {p.open ? 'Close' : 'Reopen'}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
