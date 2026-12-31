// The leave API's responses (api/leave/*), shared by the server and the browser.
import type { AwayState } from './awayMail';
import type { Balance, LeaveSettings, LeaveStatus, LeaveType } from './leave';

export interface Person {
  id: string;
  name: string;
  email: string;
}

export interface LeaveRequestView {
  id: string;
  person: Person;
  type: LeaveType;
  start: string;
  end: string;
  halfDay: boolean;
  days: number;
  status: LeaveStatus;
  note: string | null;
  createdAt: string;
  /** Entered by an administrator for this person (not a request of their own). */
  enteredBy: Person | null;
  decidedBy: Person | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** Takes over the person's e-mails during the leave (shared/awayMail.ts). */
  delegate: Person | null;
  /** An out-of-office reply is set in the company mail once the leave is approved. */
  autoReply: boolean;
  autoReplyText: string | null;
  /** Where the reply stands in the mailbox; null: not yet (waiting for approval, or not set up). */
  autoReplyState: AwayState | null;
}

/** GET /api/leave */
export interface LeaveOverview {
  year: number;
  today: string;
  balance: Balance;
  /** The signed-in person's requests in the year, newest first. */
  requests: LeaveRequestView[];
  /** Pending requests the signed-in person may approve, with the requester's balance. */
  approvals: { request: LeaveRequestView; balance: Balance }[];
  /** Has people to approve (a manager), approves business trips or is an administrator. */
  isApprover: boolean;
  /** An administrator or Leave administration (leave-admin): leave for others, sick leave, Employees. */
  managesLeave: boolean;
  /** The signed-in person's own requests are approved at once ("Leave without approval", Leave → Employees). */
  noApproval: boolean;
  /** Those who manage leave: everyone with access to Leave, to enter leave for them. */
  people: Person[];
  /** Everyone with an account, to choose who takes over the e-mails during leave. */
  colleagues: Person[];
  /** The out-of-office reply can be set in the company mail here (dhosting API, production). */
  autoReplyAvailable: boolean;
}

/** POST /api/leave */
export interface NewLeaveRequest {
  type: LeaveType;
  start: string;
  end: string;
  halfDay: boolean;
  note?: string;
  /** Administrators only: enter (already approved) leave for this person. */
  userId?: string;
  /** Takes over the e-mails during the leave. */
  delegateId?: string;
  /** Set this out-of-office reply in the company mail once the leave is approved. */
  autoReply?: boolean;
  autoReplyText?: string;
}

/** POST /api/leave/decision */
export interface LeaveDecision {
  id: string;
  /** 'retry_reply': set the out-of-office reply that the company mail refused once more (no change to the leave). */
  action: 'approve' | 'reject' | 'cancel' | 'retry_reply';
  note?: string;
}

/** GET /api/leave/calendar?month=YYYY-MM */
export interface CalendarEntry {
  personId: string;
  start: string;
  end: string;
  halfDay: boolean;
  status: 'approved' | 'pending';
  /** Only for the person, their manager and administrators; others see "Absent". */
  type: LeaveType | null;
  /** The colleague who takes over the e-mails (13.12.2026, owner's request); everyone sees it, it is who to ask. */
  delegate?: string | null;
}

export interface CalendarResponse {
  month: string;
  today: string;
  people: Person[];
  entries: CalendarEntry[];
  holidays: string[];
}

/** GET /api/leave/employees (administrators) */
export interface EmployeeRow {
  person: Person;
  isAdmin: boolean;
  /** An administrator or Leave administration: enters leave for others and sets the days. */
  managesLeave: boolean;
  /** Settings saved by an administrator; false: the defaults are shown. */
  configured: boolean;
  settings: LeaveSettings;
  manager: Person | null;
  balance: Balance;
  /** Approves everyone's business trips (table leave_trip_approvers); administrators always can. */
  approvesTrips: boolean;
  /** Own requests are approved at once, without a manager's decision (table leave_no_approval, e.g. the CEO). */
  noApproval: boolean;
  /** Days for the next year (set ahead, or "Days a year"); null outside December (see nextYear). */
  nextAllowance: number | null;
}

export interface EmployeesResponse {
  year: number;
  /** In December: the next year, whose days can be set ahead (nextLeaveYear in shared/leave.ts); otherwise null. */
  nextYear: number | null;
  employees: EmployeeRow[];
}

/** PUT /api/leave/employees (administrators) */
/** The manager is not here: it is set in User management (PATCH /api/admin/users). */
export interface EmployeeSettingsUpdate extends Omit<LeaveSettings, 'managerId'> {
  userId: string;
  /** Days granted for the current year. */
  allowance: number;
  /** In December: days for the next year; the same as annualDays = no days of its own (later changes of annualDays apply). */
  nextAllowance?: number;
  /** Approves everyone's business trips; left out = unchanged. */
  approvesTrips?: boolean;
  /** Leave without approval; administrators only; left out = unchanged. */
  noApproval?: boolean;
}
