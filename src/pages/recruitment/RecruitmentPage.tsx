import { useCallback, useEffect, useState } from 'react';
import { FileArchive, MailSearch, Plus, UserRoundSearch } from 'lucide-react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import type { FetchResult, RecruitmentSetup } from '../../../shared/recruitment.ts';
import { Button } from '../../components/Button';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { CrumbsContext, useModuleTrail } from '../../lib/breadcrumbs';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { CandidateDetail } from './CandidateDetail';
import { CandidateForm } from './CandidateForm';
import { CandidateList } from './CandidateList';
import { PracujImport } from './PracujImport';
import { PositionsPage } from './PositionsPage';
import { RecruitmentSettingsPage } from './RecruitmentSettingsPage';
import { RECRUITMENT_API, SetupContext, post } from './common';

/**
 * Recruitment (12.12.2026): candidates' applications from join@ (read every 2 hours on working days), from a package of
 * Pracuj.pl (30.12.2026) and added by hand, with the CV, a summary by Claude, statuses, notes and ratings. Recruitment administration (and administrators)
 * also keep the positions, delete candidates on request and set how long the data is kept (GDPR).
 */
export function RecruitmentPage() {
  const [setup, setSetup] = useState<RecruitmentSetup | null>(null);
  const [error, setError] = useState('');
  const [fetching, setFetching] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  const reload = useCallback(() => {
    api<RecruitmentSetup>(`${RECRUITMENT_API}&view=setup`)
      .then((s) => {
        setSetup(s);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(reload, [reload]);

  async function fetchNow() {
    setFetching(true);
    try {
      const r = await post<FetchResult>({ action: 'fetch' });
      toast.success(
        [r.imported ? `${r.imported} new application${r.imported === 1 ? '' : 's'}` : 'No new applications', r.replies ? `${r.replies} ${r.replies === 1 ? 'reply' : 'replies'} from candidates` : ''].filter(Boolean).join(', '),
        r.more ? 'More e-mails wait: they are read in the next run.' : undefined);
      reload();
      navigate('/recruitment');
    } catch (e) {
      toast.error('join@ could not be read', (e as Error).message);
      reload();
    } finally {
      setFetching(false);
    }
  }

  const admin = Boolean(setup?.me.isAdmin);
  const tabs = [
    { to: '/recruitment', label: 'Candidates' },
    { to: '/recruitment/positions', label: 'Positions' },
    { to: '/recruitment/other', label: 'Other e-mails', count: setup?.otherCount },
    ...(admin ? [{ to: '/recruitment/settings', label: 'Settings' }] : []),
  ];

  const { trail, title, facts, onTab, context } = useModuleTrail({ to: '/recruitment', label: 'Recruitment' }, tabs.map((t) => t.to));
  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        trail={trail}
        icon={UserRoundSearch}
        actions={
          onTab && setup && (
            <>
              {admin && setup.mailbox.configured && (
                <Button variant="secondary" className="min-h-11 sm:min-h-0" isLoading={fetching} onClick={fetchNow}>
                  {!fetching && <MailSearch size={16} />}
                  Check join@ now
                </Button>
              )}
              <Button variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => navigate('/recruitment/import')}>
                <FileArchive size={16} />
                Import from Pracuj.pl
              </Button>
              <Button className="min-h-11 sm:min-h-0" onClick={() => navigate('/recruitment/new')}>
                <Plus size={16} />
                Add candidate
              </Button>
            </>
          )
        }
        facts={!onTab}
      >
        {onTab ? 'Applications from join@nutripartners.co and Pracuj.pl. The summaries are written by AI: always check the CV.' : facts}
      </PageHeader>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!setup && !error && <Loading />}
      {setup && (
        <SetupContext.Provider value={{ setup, reload }}>
          <ModuleTabs label="Recruitment" tabs={tabs} />
          <CrumbsContext.Provider value={context}>
            <Routes>
              <Route index element={<CandidateList key="application" kind="application" />} />
              <Route path="other" element={<CandidateList key="other" kind="other" />} />
              <Route path="positions" element={<PositionsPage />} />
              {admin && <Route path="settings" element={<RecruitmentSettingsPage />} />}
              <Route path="new" element={<CandidateForm />} />
              <Route path="import" element={<PracujImport />} />
              <Route path=":id" element={<CandidateDetail />} />
            </Routes>
          </CrumbsContext.Provider>
        </SetupContext.Provider>
      )}
    </div>
  );
}
