// The person's own arrangement of the home page (Paweł 30.12.2026, shared/homeLayout.ts), one per kind of screen.
//
//   GET /api/people?resource=home-layout → { layouts: HomeLayouts }
//   PUT /api/people?resource=home-layout  body { device, layout | null, everywhere? } → { layouts }
//
// Always one's own. `layout: null` goes back to the usual page; `everywhere` does the same for every kind of screen.

import { cleanLayout, DEVICES, isDevice, type HomeLayouts } from '../../shared/homeLayout.js';
import { requireUser } from './auth.js';
import { handle, HttpError, json, readJson } from './http.js';
import { db } from './supabase.js';

export const isHomeLayoutRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'home-layout';

async function layoutsOf(userId: string): Promise<HomeLayouts> {
  const { data, error } = await db().from('home_layouts').select('device, layout').eq('user_id', userId);
  if (error) throw error;
  const layouts: HomeLayouts = {};
  for (const row of data ?? []) {
    const layout = cleanLayout(row.layout);
    if (isDevice(row.device) && layout) layouts[row.device] = layout;
  }
  return layouts;
}

export function homeLayoutGet(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    return json({ layouts: await layoutsOf(viewer.id) });
  });
}

export function homeLayoutPut(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    const body = await readJson<{ device?: unknown; layout?: unknown; everywhere?: unknown }>(request);
    if (!isDevice(body?.device)) throw new HttpError(400, 'Unknown kind of screen.');
    const devices = body.everywhere === true ? [...DEVICES] : [body.device];
    if (body.layout === null) {
      const { error } = await db().from('home_layouts').delete().eq('user_id', viewer.id).in('device', devices);
      if (error) throw error;
    } else {
      const layout = cleanLayout(body.layout);
      if (!layout) throw new HttpError(400, 'The layout is invalid.');
      const now = new Date().toISOString();
      const { error } = await db()
        .from('home_layouts')
        .upsert(devices.map((device) => ({ user_id: viewer.id, device, layout, updated_at: now })), { onConflict: 'user_id,device' });
      if (error) throw error;
    }
    return json({ layouts: await layoutsOf(viewer.id) });
  });
}
