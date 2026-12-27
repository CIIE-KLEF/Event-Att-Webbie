import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { request } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { SkeletonList } from '../../components/common/Skeleton';
import { formatDateTime } from '../../lib/utils';

interface AuditItem {
  id: string;
  action: string;
  entity: string;
  entity_id: string;
  actor_name?: string;
  actor_id?: string;
  ip_hash?: string;
  created_at: string;
  before?: unknown;
  after?: unknown;
}

const COUNT_KEYS: Array<[string, string]> = [
  ['facultyCreated', 'faculty created'],
  ['studentsCreated', 'students created'],
  ['updated', 'updated'],
  ['duplicates', 'duplicates'],
  ['rejected', 'rejected'],
  ['missing', 'missing details'],
  ['needsReview', 'need review'],
  ['created', 'created'],
  ['skipped', 'skipped'],
  ['invalid', 'failed']
];

function formatIssue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const o = value as Record<string, unknown>;
  const where = [
    o.row !== undefined && o.row !== null && Number(o.row) > 0 ? `Row ${o.row}` : '',
    typeof o.email === 'string' && o.email ? `(${o.email})` : '',
    typeof o.title === 'string' && o.title ? `"${o.title}"` : ''
  ]
    .filter(Boolean)
    .join(' ');
  const message =
    typeof o.message === 'string' && o.message
      ? o.message
      : typeof o.reason === 'string' && o.reason
        ? o.reason
        : '';
  if (!message) return '';
  return where ? `${where}: ${message}` : message;
}

function logDetails(item: AuditItem) {
  const after = (item.after && typeof item.after === 'object' ? item.after : {}) as Record<string, unknown>;
  const before = (item.before && typeof item.before === 'object' ? item.before : {}) as Record<string, unknown>;
  const lines: string[] = [];
  for (const source of [after, before]) {
    if (Array.isArray(source.issues)) {
      for (const issue of source.issues) {
        const text = formatIssue(issue);
        if (text && !lines.includes(text)) lines.push(text);
      }
    }
    if (Array.isArray(source.errors)) {
      for (const issue of source.errors) {
        const text = formatIssue(issue);
        if (text && !lines.includes(text)) lines.push(text);
      }
    }
  }
  const errorText = [after.error, before.error, after.reason, after.message, before.message].find(
    (value): value is string => typeof value === 'string' && value.length > 0
  );
  if (errorText && !lines.some((line) => line.includes(errorText))) {
    lines.push(errorText);
  }
  const summary = COUNT_KEYS.filter(([key]) => typeof after[key] === 'number' && Number(after[key]) > 0)
    .map(([key, label]) => `${after[key]} ${label}`)
    .join(' · ');
  const attention =
    lines.length > 0 ||
    after.status === 'needs_attention' ||
    /FAILED|ERROR|ATTENTION/.test(item.action);
  return { attention, lines, summary };
}

function prettyAction(action: string): string {
  return action
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

interface LogsViewProps {
  endpoint: string;
  title: string;
  subtitle: string;
  showActor: boolean;
}

function LogsView({ endpoint, title, subtitle, showActor }: LogsViewProps) {
  const [onlyAttention, setOnlyAttention] = useState(false);

  const { data, isLoading, isError, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['audit-logs-view', endpoint],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const qs = new URLSearchParams();
      qs.set('limit', '50');
      if (pageParam) qs.set('cursor', pageParam);
      return request<{ data: AuditItem[]; nextCursor: string | null; hasMore: boolean }>(
        `${endpoint}${qs.toString() ? `?${qs}` : ''}`
      );
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined)
  });

  const allItems = useMemo(() => (data?.pages || []).flatMap((p) => p.data), [data]);
  const items = useMemo(
    () =>
      allItems
        .map((item) => ({ item, details: logDetails(item) }))
        .filter(({ details }) => !onlyAttention || details.attention),
    [allItems, onlyAttention]
  );
  const attentionCount = useMemo(
    () => allItems.filter((item) => logDetails(item).attention).length,
    [allItems]
  );

  return (
    <div className="space-y-4">
      <header className="border-b border-line pb-5">
        <h1 className="page-title">{title}</h1>
        <p className="page-sub">{subtitle}</p>
      </header>

      <div className="flex flex-wrap gap-2 text-sm">
        <Button
          size="sm"
          variant={onlyAttention ? 'outline' : 'primary'}
          onClick={() => setOnlyAttention(false)}
        >
          All entries
        </Button>
        <Button
          size="sm"
          variant={onlyAttention ? 'primary' : 'outline'}
          onClick={() => setOnlyAttention(true)}
        >
          Needs attention · {attentionCount}
        </Button>
      </div>

      {isLoading ? (
        <SkeletonList count={5} />
      ) : isError ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-danger">
            Could not load the log. <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Retry</Button>
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {onlyAttention ? 'No failures or items that need attention.' : 'No log entries yet.'}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Time</th>
                    {showActor && <th className="px-3 py-2 font-medium">Actor</th>}
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Details and reason</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map(({ item, details }) => (
                    <tr key={item.id} className="border-b align-top last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{formatDateTime(item.created_at)}</td>
                      {showActor && <td className="px-3 py-2">{item.actor_name || item.actor_id || 'system'}</td>}
                      <td className="px-3 py-2">
                        <span className="font-medium">{prettyAction(item.action)}</span>
                        <span className="block text-[11px] text-muted-foreground">
                          {item.entity}{item.entity_id && item.entity_id !== 'bulk' ? ` · ${item.entity_id.slice(0, 12)}` : ''}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {details.attention ? (
                          <Badge variant="destructive">Needs attention</Badge>
                        ) : (
                          <Badge variant="success">Done</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {details.lines.length > 0 ? (
                          <details open={details.lines.length <= 3}>
                            <summary className="cursor-pointer text-[12.5px] font-medium text-danger">
                              {details.lines.length} {details.lines.length === 1 ? 'issue' : 'issues'} — show why
                            </summary>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] text-foreground">
                              {details.lines.slice(0, 20).map((line, index) => (
                                <li key={index}>{line}</li>
                              ))}
                              {details.lines.length > 20 && (
                                <li className="text-muted-foreground">…and {details.lines.length - 20} more in this entry.</li>
                              )}
                            </ul>
                          </details>
                        ) : (
                          <span className="text-[12px] text-muted-foreground">No issue recorded.</span>
                        )}
                        {details.summary && (
                          <span className="mt-1 block text-[11.5px] text-muted-foreground">{details.summary}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
          {hasNextPage && (
            <div className="text-center">
              <Button variant="outline" onClick={() => fetchNextPage()} disabled={isLoading}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function AuditLog() {
  return (
    <LogsView
      endpoint="/api/admin/audit-logs"
      title="Audit log"
      subtitle="Every action in the portal. Failures, import errors and items that need attention show the reason."
      showActor
    />
  );
}

export function MyLogs() {
  return (
    <LogsView
      endpoint="/api/profile/logs"
      title="My logs"
      subtitle="Your own activity, including failures from imports you ran and why they failed."
      showActor={false}
    />
  );
}
