import { ParticipationDashboard } from '../../components/analytics/ParticipationDashboard';

// Primary administrator: full Y23, Y24 and Y25 analytics, mentor filter and exports.
export function AdminAnalytics() {
  return <ParticipationDashboard title="Participation analytics" exportEndpoint="/api/admin/mentor/analytics/report" />;
}
