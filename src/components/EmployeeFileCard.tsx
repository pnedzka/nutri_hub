import { FolderLock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { seesEmployeeFiles, type FilePerson } from '../../shared/employeeFiles.ts';
import { useAuth } from '../lib/auth';
import { FILES_API } from '../pages/employeeFiles/common';
import { StatusPill } from '../pages/employeeFiles/StatusPill';
import { useApi } from '../pages/leave/useApi';
import { Card, CardBody, CardHeader } from './Card';
import { ErrorNote, Loading } from './States';

function Summary({ userId }: { userId: string }) {
  const { data, error } = useApi<{ people: FilePerson[] }>(FILES_API);
  const person = data?.people.find((p) => p.id === userId);
  const shown = person?.statuses.filter((s) => s.state !== 'optional') ?? [];
  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <FolderLock size={16} className="text-[#CC1F1F]" />
        <h2 className="text-sm font-semibold text-gray-900">Employee file</h2>
      </CardHeader>
      <CardBody className="space-y-3">
        {error && <ErrorNote>{error}</ErrorNote>}
        {!data && !error && <Loading compact />}
        {data && !person && <p className="text-sm text-gray-500">No documents.</p>}
        {person && (
          <>
            <ul aria-label="Documents" className="space-y-2">
              {shown.map((s) => <li key={s.typeId} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-900"><span className="min-w-0 [overflow-wrap:anywhere]">{s.name}</span><StatusPill status={s} /></li>)}
            </ul>
            <p className="text-sm text-gray-500"><Link to={`/employee-files/${userId}`} className="link">Open the file</Link> to see and add documents.</p>
          </>
        )}
      </CardBody>
    </Card>
  );
}

/** User management → Edit: the person's documents at a glance, for people with "Employee files" (29.12.2026). */
export function EmployeeFileCard({ userId }: { userId: string }) {
  const user = useAuth((s) => s.user);
  return user && seesEmployeeFiles(user) ? <Summary userId={userId} /> : null;
}
