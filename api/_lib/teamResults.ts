// "Team results" (Paweł 30.12.2026, README "Sales performance"): the home page widget for the board and the C-level.
//
//   GET /api/people?resource=dashboard&widget=team → TeamResults (shared/teamResults.ts)
//
// For administrators and people with Sales performance ('sales'), who see all of it under /sales. The same database
// functions as there (and the same minute of cache); no pay or commission, no text of e-mails.

import { canSeeWidget, dayOf, shiftDay } from '../../shared/dashboard.js';
import { quarterOf, quarterStart } from '../../shared/myResults.js';
import type { SalesBoard } from '../../shared/salesApi.js';
import { INQUIRY_DAYS, teamResultsOf } from '../../shared/teamResults.js';
import { requireUser } from './auth.js';
import { HttpError, handle, json } from './http.js';
import { call, inquiries, missingCosts, salesAvailable } from './sales.js';

export const isTeamResultsRequest = (request: Request) => new URL(request.url).searchParams.get('widget') === 'team';

export function teamResultsGet(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    if (!salesAvailable()) throw new HttpError(404, 'Sales performance is not available yet.');
    if (!canSeeWidget({ role: viewer.role, apps: viewer.apps, department: null }, 'team')) throw new HttpError(403, 'This widget is not available to you.');
    const today = dayOf(new Date());
    const quarter = quarterOf(quarterStart(today), today);
    const [board, missing, inq] = await Promise.all([
      call<SalesBoard | null>('sales_board_period', { p_from: quarter.from, p_to: today }, true),
      missingCosts({ p_from: quarter.from, p_to: quarter.to }),
      inquiries(null, { p_from: shiftDay(today, 1 - INQUIRY_DAYS), p_to: today }),
    ]);
    if (!board?.pace) throw new HttpError(500, 'The central database returned no results of the team.');
    // A zero may mean that the trader's margin is not connected yet: only for those the database is asked.
    const zero = board.pace.traders.filter((t) => Number(t.eur) === 0).map((t) => Number(t.employeeId));
    const connected = await Promise.all(
      zero.map((id) => call<{ inNutriflow: boolean } | null>('my_results', { p_email: null, p_employee_id: id, p_from: quarter.from, p_to: quarter.to }, true)),
    );
    const notConnected = new Set(zero.filter((_, i) => connected[i]?.inNutriflow === false));
    return json(teamResultsOf({ ...board, pace: board.pace }, missing, inq, notConnected));
  });
}
