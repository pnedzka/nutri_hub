import type { HomeWidgetId } from '../../../shared/homeLayout';
import { LatestNews } from '../../components/LatestNews';
import { CalendarWidget } from './CalendarWidget';
import { ContestWidget } from './ContestWidget';
import { ContractsWidget } from './ContractsWidget';
import { DeliveriesWidget } from './DeliveriesWidget';
import { DoorCodesWidget } from './DoorCodesWidget';
import { LeaderboardWidget } from './LeaderboardWidget';
import { RecruitmentWidget } from './RecruitmentWidget';
import { ResultsWidget } from './ResultsWidget';
import { TeamResultsWidget } from './TeamResultsWidget';

/** A widget of the home page by its id (HOME_WIDGETS, shared/homeLayout.ts). */
export function HomeWidget({ id }: { id: HomeWidgetId }) {
  switch (id) {
    case 'door-codes': return <DoorCodesWidget />;
    case 'news': return <LatestNews />;
    case 'team': return <TeamResultsWidget />;
    case 'results': return <ResultsWidget />;
    case 'contest': return <ContestWidget />;
    case 'contracts': return <ContractsWidget />;
    case 'deliveries': return <DeliveriesWidget />;
    case 'leaderboard': return <LeaderboardWidget />;
    case 'recruitment': return <RecruitmentWidget />;
    case 'calendar': return <CalendarWidget />;
  }
}
