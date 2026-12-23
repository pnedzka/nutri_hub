import { useEffect, useState } from 'react';
import { FileSignature, Plus } from 'lucide-react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { ContractSetup } from '../../../shared/contractsApi.ts';
import { Button } from '../../components/Button';
import { api } from '../../lib/api';
import { CONTRACTS_API, SetupContext } from './common';
import { ArchiveDetail, ArchiveList } from './Archive';
import { ContractDetail } from './ContractDetail';
import { ContractForm } from './ContractForm';
import { ContractList } from './ContractList';
import { ContractSettings } from './ContractSettings';
import { Deliveries } from './Deliveries';
import { PackingListPage } from './PackingLists';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { CrumbsContext, useModuleTrail } from '../../lib/breadcrumbs';
import { ErrorNote } from '../../components/States';

/** Every list of the module, also one without a tab for this person (/contracts/mine of a trader, from an older link). */
const LISTS = ['mine', 'todo', 'all', 'deliveries', 'shipping', 'archive', 'settings'].map((p) => `/contracts/${p}`);

/**
 * Contract generator: traders generate sales and purchase contracts, administration accepts them after entering the
 * order in enova, Marcin Niećko (up to 100 000 EUR net) or a board member signs them, and the trader sends the
 * contract with the terms to the client and uploads the scan the client signed.
 */
export function ContractsPage() {
  const location = useLocation();
  const [setup, setSetup] = useState<ContractSetup | null>(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    api<ContractSetup>(`${CONTRACTS_API}&view=setup`)
      .then(setSetup)
      .catch((e: Error) => setError(e.message));
  }, []);

  const reviewer = Boolean(setup && (setup.me.isContractAdmin || setup.me.canSign));
  const trader = Boolean(setup && setup.owners.length > 0);
  const packing = Boolean(setup?.me.preparesPacking || setup?.me.signsPacking);
  // Sign packing lists without Contract signing (14.12.2026): Settings holds their signature image.
  const settings = reviewer || Boolean(setup?.me.signsPacking);
  // View contracts (read only, 9.12.2026): logistics sees every contract; with nothing else they start there.
  const seesAll = reviewer || Boolean(setup?.me.viewsAll);
  // Logistics (View contracts, also with Prepare packing lists, 18.12.2026) makes no contracts: it starts on the
  // delivery plan instead of an empty My contracts.
  const deliveriesFirst = Boolean(setup) && !reviewer && !trader && seesAll;
  // People who accept or sign contracts start on what waits for them (S10 of the UI audit, 26.11.2026); their own
  // contracts are one tab further. Everyone else starts on their own contracts.
  const tabs = [
    ...(reviewer ? [{ to: '/contracts', label: 'To do' }] : []),
    // Logistics starts on the delivery plan (9.12.2026).
    ...(deliveriesFirst ? [{ to: '/contracts', label: 'Deliveries' }] : []),
    ...(deliveriesFirst ? [] : [{ to: reviewer ? '/contracts/mine' : '/contracts', label: 'My contracts' }]),
    ...(seesAll ? [{ to: '/contracts/all', label: 'All contracts' }] : []),
    // Traders too, with their own contracts only (Paweł 10.12.2026; the server filters).
    ...((seesAll || trader) && !deliveriesFirst ? [{ to: '/contracts/deliveries', label: 'Deliveries' }] : []),
    ...(packing ? [{ to: '/contracts/shipping', label: 'To ship' }] : []),
    // Logistics (View contracts) too, the whole archive without files (Paweł 16.12.2026).
    { to: '/contracts/archive', label: 'Archive (old intranet)' },
    ...(settings ? [{ to: '/contracts/settings', label: 'Settings' }] : []),
  ];

  const { trail, title, facts, onTab, context } = useModuleTrail({ to: '/contracts', label: 'Contracts' }, LISTS);
  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        icon={FileSignature}
        trail={trail}
        actions={
          onTab && trader && (
            <Button className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5" onClick={() => navigate('/contracts/new')}>
              <Plus size={16} />
              New contract
            </Button>
          )
        }
        facts={!onTab}
      >
        {onTab ? 'Sales and purchase contracts: generate, accept, sign and send them to the client.' : facts}
      </PageHeader>
      {error && <ErrorNote>{error}</ErrorNote>}
      {setup && (
        <SetupContext.Provider value={setup}>
          <ModuleTabs label="Contracts" tabs={tabs} />
          <CrumbsContext.Provider value={context}>
            <Routes>
              <Route index element={deliveriesFirst ? <Deliveries /> : <ContractList key="index" scope={reviewer ? 'todo' : 'mine'} />} />
              {(seesAll || trader) && <Route path="deliveries" element={<Deliveries />} />}
              <Route path="mine" element={<ContractList key="mine" scope="mine" />} />
              {reviewer && <Route path="todo" element={<ContractList key="todo" scope="todo" />} />}
              {/* The home page's Contracts widget links here; people who do not see all contracts get their own. */}
              <Route path="all" element={<ContractList key="all" scope={seesAll ? 'all' : 'mine'} />} />
              {packing && <Route path="shipping" element={<ContractList key="shipping" scope="shipping" />} />}
              {settings && <Route path="settings" element={<ContractSettings />} />}
              <Route path="archive" element={<ArchiveList />} />
              <Route path="archive/:id" element={<ArchiveDetail />} />
              <Route path="new" element={<ContractForm key={location.search} />} />
              <Route path=":id/edit" element={<ContractForm />} />
              <Route path=":id/packing-lists/:plId" element={<PackingListPage key={location.pathname} />} />
              <Route path=":id" element={<ContractDetail />} />
            </Routes>
          </CrumbsContext.Provider>
        </SetupContext.Provider>
      )}
    </div>
  );
}
