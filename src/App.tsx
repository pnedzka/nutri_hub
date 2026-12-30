import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ConfirmHost } from './components/ConfirmHost';
import { Loading } from './components/States';
import { Toasts } from './components/Toasts';
import { canEditProfiles, canUse, seesRegulatory, type AppId } from '../shared/access.ts';
import { seesEquipment, seesOnboarding } from '../shared/onboarding.ts';
import { usesContracts } from '../shared/contractsApi.ts';
import { available, seesCalendar } from './apps';
import { useAuth } from './lib/auth';
import { CalendarPage } from './pages/calendar/CalendarPage';
import { RegulatoryPage } from './pages/regulatory/RegulatoryPage';
import { RecruitmentPage } from './pages/recruitment/RecruitmentPage';
import { ApexPage } from './pages/apex/ApexPage';
import { ApexHistory } from './pages/apex/ApexHistory';
import { ApexInsights } from './pages/apex/ApexInsights';
import { InterviewAnswerPage } from './pages/InterviewAnswerPage';
import { CallsPage } from './pages/calls/CallsPage';
import { ToolInvoicesPage } from './pages/toolInvoices/ToolInvoicesPage';
import { DownloadsPage } from './pages/downloads/DownloadsPage';
import { EmployeeFilesPage } from './pages/employeeFiles/EmployeeFilesPage';
import { EquipmentPage } from './pages/equipment/EquipmentPage';
import { OnboardingPage } from './pages/onboarding/OnboardingPage';
import { SalesPage } from './pages/sales/SalesPage';
import { ResultsPage } from './pages/results/ResultsPage';
import { ContestsPage } from './pages/ContestsPage';
import { ComplaintsPage } from './pages/complaints/ComplaintsPage';
import { ContractsPage } from './pages/contracts/ContractsPage';
import { CustomizePage } from './pages/home/CustomizePage';
import { HomePage } from './pages/HomePage';
import { LeavePage } from './pages/leave/LeavePage';
import { LoginPage } from './pages/LoginPage';
import { MfaPage } from './pages/MfaPage';
import { NewUserPage } from './pages/NewUserPage';
import { NewsPage } from './pages/news/NewsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ClientTransfersPage } from './pages/ClientTransfersPage';
import { ProfilePage } from './pages/ProfilePage';
import { PurchasePage } from './pages/purchase/PurchasePage';
import { SetPasswordPage } from './pages/SetPasswordPage';
import { SetupPage } from './pages/SetupPage';
import { SsoPage } from './pages/SsoPage';
import { TeamPage } from './pages/team/TeamPage';
import { UserEditPage } from './pages/UserEditPage';
import { UsersPage } from './pages/UsersPage';

// With its animation library, so only the administrators who open it download it.
const AiCostsPage = lazy(() => import('./pages/aiCosts/AiCostsPage'));

function Spinner() {
  return (
    <div className="min-h-screen flex items-center justify-center text-sm text-gray-500">
      <span className="animate-spin h-5 w-5 mr-3 rounded-full border-2 border-gray-300 border-t-[#CC1F1F]" />
      Loading…
    </div>
  );
}

function AdminOnly({ children }: { children: ReactNode }) {
  const role = useAuth((s) => s.user?.role);
  return role === 'admin' ? <>{children}</> : <Navigate to="/" replace />;
}

/**
 * User management: administrators, people with "Create user accounts" (only the form for a new account) and people
 * with "Edit user profiles" (the list and Edit, without roles, apps and passwords).
 */
function AccountCreatorsOnly({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && (canUse(user, 'create-users') || canEditProfiles(user)) ? <>{children}</> : <Navigate to="/" replace />;
}

function CreatorsOnly({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && canUse(user, 'create-users') ? <>{children}</> : <Navigate to="/" replace />;
}

function ProfileEditorsOnly({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && canEditProfiles(user) ? <>{children}</> : <Navigate to="/" replace />;
}

/** A module of the hub (News, Leave, Purchase Manager) for the people who may use it; the API checks access again. */
function AppOnly({ app, children }: { app: AppId; children: ReactNode }) {
  const user = useAuth((s) => s.user);
  // The Contract generator opens for traders, administration and the people who sign (three permissions).
  const allowed = user && (app === 'contracts' ? usesContracts(user) : canUse(user, app));
  return allowed ? <>{children}</> : <Navigate to="/" replace />;
}

/** Sales performance, or only its Commissions tab for "Commission settlements" (30.12.2026). */
function SalesOnly({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && (canUse(user, 'sales') || canUse(user, 'commissions')) ? <>{children}</> : <Navigate to="/" replace />;
}

/** The Calendar module: the people who see the calendar widget; the API checks again. */
function CalendarOnly({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && seesCalendar(user) ? <>{children}</> : <Navigate to="/" replace />;
}

/** Regulatory status: everyone who works with products (Contracts, Purchase Manager); the API checks again. */
function RegulatoryOnly({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && seesRegulatory(user) ? <>{children}</> : <Navigate to="/" replace />;
}

/** Onboarding: its permission and people who create user accounts; the API checks again. */
function OnboardingOnly({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && seesOnboarding(user) ? <>{children}</> : <Navigate to="/" replace />;
}

/** The register of equipment: its permission and everyone who opens Onboarding; the API checks again. */
function EquipmentOnly({ children }: { children: ReactNode }) {
  const user = useAuth((s) => s.user);
  return user && seesEquipment(user) ? <>{children}</> : <Navigate to="/" replace />;
}

export default function App() {
  const { status, init, passwordSetup, mfa } = useAuth();
  useEffect(() => init(), [init]);

  let content: ReactNode;
  // A candidate's answer to an interview (Recruitment, 13.12.2026): a public page from the e-mail, without signing in.
  const answerToken = available('recruitment') ? /^\/interview\/([0-9a-f]{64})\/?$/.exec(window.location.pathname)?.[1] : undefined;
  if (answerToken) return <InterviewAnswerPage token={answerToken} />;
  if (status === 'loading') content = <Spinner />;
  else if (status === 'unconfigured') content = <SetupPage />;
  else if (status !== 'signedIn') content = <LoginPage />;
  // Two-step verification before anything else, also before a new password from an e-mail link.
  else if (mfa) content = <MfaPage />;
  else if (passwordSetup) content = <SetPasswordPage />;
  else
    content = (
      <Layout>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/customize" element={<CustomizePage />} />
          {available('news') && <Route path="/news/*" element={<AppOnly app="news"><NewsPage /></AppOnly>} />}
          {available('leave') && <Route path="/leave/*" element={<AppOnly app="leave"><LeavePage /></AppOnly>} />}
          {available('contracts') && <Route path="/contracts/*" element={<AppOnly app="contracts"><ContractsPage /></AppOnly>} />}
          {available('complaints') && <Route path="/complaints/*" element={<AppOnly app="complaints"><ComplaintsPage /></AppOnly>} />}
          {available('purchase') && <Route path="/purchase/*" element={<AppOnly app="purchase"><PurchasePage /></AppOnly>} />}
          {available('regulatory') && <Route path="/regulatory/*" element={<RegulatoryOnly><RegulatoryPage /></RegulatoryOnly>} />}
          {available('recruitment') && <Route path="/recruitment/*" element={<AppOnly app="recruitment"><RecruitmentPage /></AppOnly>} />}
          {available('apex-chat') && <Route path="/apex" element={<AppOnly app="apex-chat"><ApexPage /></AppOnly>} />}
          {available('apex-chat') && <Route path="/apex/history" element={<AppOnly app="apex-chat"><AdminOnly><ApexHistory /></AdminOnly></AppOnly>} />}
          {available('apex-chat') && <Route path="/apex/insights" element={<AppOnly app="apex-chat"><AdminOnly><ApexInsights /></AdminOnly></AppOnly>} />}
          <Route path="/calendar/*" element={<CalendarOnly><CalendarPage /></CalendarOnly>} />
          <Route path="/team" element={<TeamPage />} />
          <Route path="/team/files/*" element={<AppOnly app="employee-files"><EmployeeFilesPage /></AppOnly>} />
          <Route path="/downloads" element={<DownloadsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/client-transfers" element={<ClientTransfersPage />} />
          <Route path="/users" element={<AccountCreatorsOnly><UsersPage /></AccountCreatorsOnly>} />
          <Route path="/users/new" element={<CreatorsOnly><NewUserPage /></CreatorsOnly>} />
          <Route path="/users/:id" element={<ProfileEditorsOnly><UserEditPage /></ProfileEditorsOnly>} />
          <Route path="/contests" element={<AppOnly app="contests"><ContestsPage /></AppOnly>} />
          {available('calls') && <Route path="/calls" element={<AppOnly app="phone-calls"><CallsPage /></AppOnly>} />}
          {available('tool-invoices') && <Route path="/tool-invoices/*" element={<AppOnly app="tool-invoices"><ToolInvoicesPage /></AppOnly>} />}
          {available('onboarding') && <Route path="/onboarding/*" element={<OnboardingOnly><OnboardingPage /></OnboardingOnly>} />}
          {available('equipment') && <Route path="/equipment" element={<EquipmentOnly><EquipmentPage /></EquipmentOnly>} />}
          {available('ai-costs') && <Route path="/ai-costs/*" element={<AdminOnly><Suspense fallback={<Loading />}><AiCostsPage /></Suspense></AdminOnly>} />}
          {available('sales') && <Route path="/sales/*" element={<SalesOnly><SalesPage /></SalesOnly>} />}
          {/* The server says who has results: Trade, or a reader of Sales performance with ?trader= (30.12.2026). */}
          {available('sales') && <Route path="/results" element={<ResultsPage />} />}
          <Route path="/sso" element={<SsoPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    );

  return (
    <>
      {content}
      <ConfirmHost />
      <Toasts />
    </>
  );
}
