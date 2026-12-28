import { MonitorSmartphone } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { HOME } from '../../lib/breadcrumbs';
import { EquipmentList } from './EquipmentList';

/**
 * Equipment (/equipment, Paweł 28.12.2026: a module of its own instead of a tab of Onboarding): the register of company
 * equipment. The API and the rules stay with Onboarding (api/_lib/onboarding.ts, shared/onboarding.ts), which reserves
 * devices for new people.
 */
export function EquipmentPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Equipment" trail={[HOME]} icon={MonitorSmartphone}>What the company has, who has it and what is free.</PageHeader>
      <EquipmentList />
    </div>
  );
}
