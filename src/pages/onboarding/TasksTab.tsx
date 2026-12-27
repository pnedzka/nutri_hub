import { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  cleanTask, offsetLabel, OFFSET_MAX, OFFSET_MIN, SCOPE_NAMES, SCOPES, STAGE_NAMES, STAGES,
  type Helper, type Scope, type Stage, type TemplateTask,
} from '../../../shared/onboarding.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { ErrorNote, Loading } from '../../components/States';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { ONBOARDING_API, post } from './common';

function TaskDialog({ task, helpers, onClose, onSaved }: { task: TemplateTask | null; helpers: Helper[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    stage: task?.stage ?? ('equipment' as Stage), title: task?.title ?? '', instructions: task?.instructions ?? '', scope: task?.scope ?? ('any' as Scope),
    departments: task?.departments.join(', ') ?? '', offsetDays: String(task?.offsetDays ?? 0), assigneeId: task?.assigneeId ?? '',
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await post({ action: 'taskSave', task: cleanTask({ ...form, departments: form.departments.split(',') }), ...(task ? { id: task.id } : {}) });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={task ? 'Edit task' : 'Add a task'} onClose={onClose} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="task-form" isLoading={busy}>Save</Button>
      </>
    }>
      <form id="task-form" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <Input id="task-title" label="Task" autoComplete="off" value={form.title} onChange={(e) => set({ title: e.target.value })} />
        <Textarea id="task-instructions" label="Instructions" rows={6} value={form.instructions} onChange={(e) => set({ instructions: e.target.value })} hint="Never write passwords here." />
        <Select id="task-stage" label="Stage" value={form.stage} onChange={(e) => set({ stage: e.target.value as Stage })}>
          {STAGES.map((s) => <option key={s} value={s}>{STAGE_NAMES[s]}</option>)}
        </Select>
        <Select id="task-scope" label="For" value={form.scope} onChange={(e) => set({ scope: e.target.value as Scope })}>
          {SCOPES.map((s) => <option key={s} value={s}>{SCOPE_NAMES[s]}</option>)}
        </Select>
        <div>
          <Input id="task-departments" label="Departments" autoComplete="off" placeholder="All" value={form.departments} onChange={(e) => set({ departments: e.target.value })} />
          <p className="mt-1 text-xs text-gray-500">Separate them with commas. Empty: every department.</p>
        </div>
        <div>
          <Input id="task-offset" label="Due, in working days from the start" type="number" min={OFFSET_MIN} max={OFFSET_MAX} value={form.offsetDays} onChange={(e) => set({ offsetDays: e.target.value })} />
          <p className="mt-1 text-xs text-gray-500">-2 is two working days before the start, 0 the first day.</p>
        </div>
        <Select id="task-assignee" label="Done by" value={form.assigneeId} onChange={(e) => set({ assigneeId: e.target.value })} hint="People who can open Onboarding.">
          <option value="">Whoever leads the onboarding</option>
          {helpers.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        </Select>
      </form>
    </Dialog>
  );
}

/** The tasks every new list starts with. Changes count for lists started later; lists already open stay as they are. */
export function TasksTab() {
  const { data, error, reload } = useApi<{ tasks: TemplateTask[]; helpers: Helper[] }>(`${ONBOARDING_API}&view=tasks`);
  const [editing, setEditing] = useState<{ task: TemplateTask | null } | null>(null);
  const toast = useToast();
  const run = async (body: Record<string, unknown>) => {
    try {
      await post(body);
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    }
    reload();
  };
  const remove = async (task: TemplateTask) => {
    if (await askConfirm(`Remove "${task.title}"?\n\nNew lists will not have it. Lists already started keep it.`)) await run({ action: 'taskRemove', id: task.id });
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60 text-sm text-gray-500">Every new list starts with these tasks. A change counts for lists started from now on.</p>
        <Button disabled={!data} onClick={() => setEditing({ task: null })}><Plus size={16} />Add a task</Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && STAGES.map((stage) => {
        const tasks = data.tasks.filter((t) => t.stage === stage);
        if (!tasks.length) return null;
        return (
          <Card key={stage} className="p-5">
            <h2 className="font-semibold text-gray-900">{STAGE_NAMES[stage]}</h2>
            <ul className="mt-2 divide-y divide-gray-100">
              {tasks.map((task, i) => (
                <li key={task.id} aria-label={task.title} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{task.title}</p>
                    <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">
                      {[offsetLabel(task.offsetDays), task.scope !== 'any' && SCOPE_NAMES[task.scope], task.departments.length && `Only ${task.departments.join(', ')}`,
                        task.assigneeId && (data.helpers.find((h) => h.id === task.assigneeId)?.name ?? 'Someone without access'), task.auto && 'ticked by the Intranet'].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <ActionsMenu label={`Actions for ${task.title}`} actions={[
                    { label: 'Edit', onSelect: () => setEditing({ task }) },
                    ...(i > 0 ? [{ label: 'Move up', onSelect: () => void run({ action: 'taskMove', id: task.id, up: true }) }] : []),
                    ...(i < tasks.length - 1 ? [{ label: 'Move down', onSelect: () => void run({ action: 'taskMove', id: task.id, up: false }) }] : []),
                    { label: 'Remove', danger: true, onSelect: () => void remove(task), disabledReason: task.auto ? 'The Intranet ticks it itself. Mark it as not needed on a list.' : undefined },
                  ]} />
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      {editing && data && <TaskDialog task={editing.task} helpers={data.helpers} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast.success('Saved'); reload(); }} />}
    </div>
  );
}
