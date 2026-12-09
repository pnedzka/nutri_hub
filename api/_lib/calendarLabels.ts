// Labels of the company calendar's events (decision of 9.12.2026): a name and a colour (Google's colorId), chosen when
// adding an event. The list is in the hub's database (public.calendar_labels, only this server reads and writes it)
// and is kept by administrators and "Manage calendar labels" (managesCalendarLabels, shared/dashboard.ts). Served by
// api/people.ts with ?resource=dashboard&widget=labels (POST = add, PATCH { id } = change, DELETE { id } = delete);
// the widget gets the list with its week (CalendarWeek.labels).

import { CalendarEventError, cleanLabel, isLabelColor, isLabelId, managesCalendarLabels, type CalendarLabel } from '../../shared/dashboard.js';
import { requireUser } from './auth.js';
import { HttpError, handle, json, readJson } from './http.js';
import { db } from './supabase.js';

export async function listLabels(): Promise<CalendarLabel[]> {
  const { data, error } = await db().from('calendar_labels').select('id, name, color').order('name');
  if (error) throw error;
  return (data ?? [])
    .filter((r) => isLabelColor(r.color))
    .map((r) => ({ id: String(r.id), name: String(r.name), color: r.color }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

/** The colorId of a label for Google; throws 400 when the label no longer exists. */
export async function labelColor(id: string | null): Promise<string | null> {
  if (!id) return null;
  const { data, error } = await db().from('calendar_labels').select('color').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(400, 'This label no longer exists. Choose another one.');
  return String(data.color);
}

export const isLabelsRequest = (request: Request) => new URL(request.url).searchParams.get('widget') === 'labels';

async function labelManager(request: Request) {
  const viewer = await requireUser(request);
  if (!managesCalendarLabels(viewer)) throw new HttpError(403, 'You are not allowed to manage the labels of calendar events.');
  return viewer;
}

function clean(body: unknown) {
  try {
    return cleanLabel(body);
  } catch (error) {
    if (error instanceof CalendarEventError) throw new HttpError(400, error.message);
    throw error;
  }
}

const idOf = (value: unknown) => {
  if (!isLabelId(value)) throw new HttpError(400, 'Label ID is invalid.');
  return value;
};

const taken = (error: { code?: string } | null) => {
  if (error?.code === '23505') throw new HttpError(409, 'A label with this name already exists.');
  if (error) throw error;
};

/** POST: a new label; PATCH: its new name or colour; DELETE: removes it (events keep no label then). */
export function labelsHandler(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await labelManager(request);
    const body = await readJson<Record<string, unknown>>(request);
    if (request.method === 'POST') {
      const label = clean(body);
      const { data, error } = await db().from('calendar_labels').insert({ ...label, created_by: viewer.id }).select('id, name, color').single();
      taken(error);
      return json({ label: data as CalendarLabel }, 201);
    }
    const id = idOf(body.id);
    if (request.method === 'PATCH') {
      const label = clean(body);
      const { data, error } = await db().from('calendar_labels').update(label).eq('id', id).select('id, name, color').maybeSingle();
      taken(error);
      if (!data) throw new HttpError(404, 'This label no longer exists.');
      return json({ label: data as CalendarLabel });
    }
    const { error } = await db().from('calendar_labels').delete().eq('id', id);
    if (error) throw error;
    return json({ ok: true });
  });
}
