import { problemsOf, statusPhrase, statusText, type DocumentState, type FilePerson, type TypeStatus } from '../../../shared/employeeFiles.ts';
import { Pill, type PillTone } from '../../components/Pill';

const TONE: Record<DocumentState, PillTone> = { missing: 'red', expired: 'red', expiring: 'amber', ok: 'green', 'not-needed': 'muted', optional: 'muted' };

export const StatusPill = ({ status }: { status: TypeStatus }) => <Pill tone={TONE[status.state]}>{statusText(status)}</Pill>;

/** What a person's file lacks, each with the kind of document. */
export function ProblemPills({ person }: { person: FilePerson }) {
  if (person.left) return <Pill>Former employee</Pill>;
  const problems = problemsOf(person);
  if (!problems.length) return <Pill tone="green">Complete</Pill>;
  // A long name of a document wraps instead of leaving the screen.
  return <>{problems.map((s) => <Pill key={s.typeId} tone={TONE[s.state]} className="!whitespace-normal [overflow-wrap:anywhere]">{statusPhrase(s)}</Pill>)}</>;
}
