import { MonitorSmartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { seesOnboarding, TYPE_NAMES, type HeldDevice } from '../../shared/onboarding.ts';
import { available } from '../apps';
import { useAuth } from '../lib/auth';
import { ONBOARDING_API } from '../pages/onboarding/common';
import { useApi } from '../pages/leave/useApi';
import { Card, CardBody, CardHeader } from './Card';
import { ErrorNote, Loading } from './States';

function Devices({ userId }: { userId?: string }) {
  const user = useAuth((s) => s.user);
  const { data, error } = useApi<{ equipment: HeldDevice[] }>(`${ONBOARDING_API}&view=held${userId ? `&user=${encodeURIComponent(userId)}` : ''}`);
  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <MonitorSmartphone size={16} className="text-[#CC1F1F]" />
        <h2 className="text-sm font-semibold text-gray-900">Company equipment</h2>
      </CardHeader>
      <CardBody className="space-y-3">
        {error && <ErrorNote>{error}</ErrorNote>}
        {!data && !error && <Loading compact />}
        {data && !data.equipment.length && <p className="text-sm text-gray-500">{userId ? 'No equipment is registered to this person.' : 'No equipment is registered to you.'}</p>}
        {data && data.equipment.length > 0 && (
          <ul aria-label="Company equipment" className="divide-y divide-gray-100">
            {data.equipment.map((e) => (
              <li key={e.id} className="py-2 first:pt-0">
                <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{e.model}</p>
                <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{[TYPE_NAMES[e.type], e.code, e.serial && `S/N ${e.serial}`].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
          </ul>
        )}
        {user && seesOnboarding(user)
          ? <p className="text-sm text-gray-500">Change it in <Link to="/onboarding/equipment" className="link">Onboarding → Equipment</Link>.</p>
          : data && <p className="text-sm text-gray-500">Something is missing or wrong? Tell administration.</p>}
      </CardBody>
    </Card>
  );
}

/**
 * The company equipment a person has (Paweł 28.12.2026): one's own on My profile; in User management → Edit the person's
 * (`userId`), for people who open the register.
 */
export function EquipmentCard({ userId }: { userId?: string }) {
  const user = useAuth((s) => s.user);
  if (!available('onboarding') || !user || (userId && !seesOnboarding(user))) return null;
  return <Devices userId={userId} />;
}
