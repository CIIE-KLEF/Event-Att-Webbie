import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { request } from '../../lib/api';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent } from '../../components/ui/card';
import { SkeletonList } from '../../components/common/Skeleton';
import type { PortalEvent } from '@shared/types';
import {
  DEADLINE_LABELS,
  DEADLINE_TONE,
  MODE_LABELS,
  deadlineState,
  deadlineText,
  eventPosterUrl,
  eventQrUrl,
  shortDate
} from '../../lib/events';

type FilterKey = 'all' | 'upcoming' | 'open' | 'closing_soon' | 'closed';

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'open', label: 'Open applications' },
  { key: 'closing_soon', label: 'Closing soon' },
  { key: 'closed', label: 'Closed' }
];

export function EventsPage() {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [mode, setMode] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['events', 'public'],
    queryFn: () => request<{ data: PortalEvent[] }>('/api/events?scope=public'),
    staleTime: 60_000
  });

  const events = data?.data ?? [];

  const categories = useMemo(
    () => [...new Set(events.map((e) => e.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [events]
  );

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return events.filter((event) => {
      if (term && !event.title.toLowerCase().includes(term) && !event.organisation.toLowerCase().includes(term)) {
        return false;
      }
      if (category && event.category !== category) return false;
      if (mode && (event.event_mode || '') !== mode) return false;
      const state = deadlineState(event);
      if (filter === 'all') return true;
      if (filter === 'closed') return state === 'closed';
      if (filter === 'closing_soon') return state === 'closing_soon';
      if (filter === 'open') return state !== 'closed';
      if (filter === 'upcoming') return state !== 'closed';
      return true;
    });
  }, [events, search, category, mode, filter]);

  const hasFilters = !!search || !!category || !!mode || filter !== 'all';

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <p className="text-[12px] font-semibold text-accent-600">Events &amp; opportunities</p>
        <h1 className="mt-2 page-title">Events</h1>
        <p className="page-sub">
          Published events, funding programmes and competitions. Open a card for full details, eligibility,
          deadlines and the official application link.
        </p>
      </header>

      <section aria-label="Search and filters" className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[1fr_170px_160px]">
          <Input
            placeholder="Search by event name or organisation"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search events"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-10 rounded-md border border-line bg-card px-3 text-sm"
            aria-label="Filter by category"
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            className="h-10 rounded-md border border-line bg-card px-3 text-sm"
            aria-label="Filter by mode"
          >
            <option value="">Any mode</option>
            <option value="online">Online</option>
            <option value="offline">Offline / in person</option>
            <option value="hybrid">Hybrid</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={
                filter === f.key
                  ? 'border border-accent-600 bg-accent-50 px-3 py-1.5 text-[12.5px] font-semibold text-accent-700'
                  : 'border border-line bg-card px-3 py-1.5 text-[12.5px] font-medium text-muted-foreground hover:text-foreground'
              }
            >
              {f.label}
            </button>
          ))}
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setCategory('');
                setMode('');
                setFilter('all');
              }}
              className="ml-1 px-2 py-1.5 text-[12.5px] font-medium text-accent-600 underline-offset-4 hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      </section>

      {isLoading ? (
        <SkeletonList count={4} />
      ) : isError ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-danger">
            Events could not load.{' '}
            <Button variant="ghost" size="sm" onClick={() => refetch()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : visible.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-display text-lg">No events to show</p>
            <p className="mt-1 text-[13.5px] text-muted-foreground">
              {events.length === 0
                ? 'No events are published yet. Check again soon.'
                : 'No event matches these filters. Try a different search or clear the filters.'}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {visible.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </div>
      )}
    </div>
  );
}

export function EventCard({ event }: { event: PortalEvent }) {
  const state = deadlineState(event);
  const [posterFailed, setPosterFailed] = useState(false);
  const showPoster = !!event.poster_path && !posterFailed;

  return (
    <article className="flex h-full flex-col overflow-hidden border border-line bg-card shadow-dossier">
      <Link to={`/events/${event.id}`} className="block">
        {showPoster ? (
          <img
            src={eventPosterUrl(event.id)}
            alt={`${event.title} poster`}
            loading="lazy"
            className="h-44 w-full object-cover"
            onError={() => setPosterFailed(true)}
          />
        ) : (
          <div className="flex h-28 flex-col items-center justify-center gap-1.5 border-b border-line bg-gradient-to-br from-primary-50 to-muted px-4 text-center">
            <img src="/logo.webp" alt="" className="h-6 w-auto opacity-70" loading="lazy" />
            <p className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-primary-700">{event.category}</p>
          </div>
        )}
      </Link>

      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="default">{event.category}</Badge>
          <Badge variant={DEADLINE_TONE[state]}>{DEADLINE_LABELS[state]}</Badge>
        </div>

        <div>
          <Link to={`/events/${event.id}`} className="font-display text-[19px] leading-snug tracking-tight hover:text-accent-600">
            {event.title}
          </Link>
          <p className="mt-0.5 text-[12.5px] font-medium text-muted-foreground">{event.organisation}</p>
        </div>

        {event.short_description && (
          <p className="line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">{event.short_description}</p>
        )}

        <dl className="mt-auto space-y-1 border-t border-line pt-3 text-[12.5px]">
          <div className="flex gap-2">
            <dt className="w-[86px] shrink-0 text-muted-foreground">Deadline</dt>
            <dd className="font-medium">{deadlineText(event)}</dd>
          </div>
          {event.eligibility && (
            <div className="flex gap-2">
              <dt className="w-[86px] shrink-0 text-muted-foreground">Eligibility</dt>
              <dd className="line-clamp-2">{event.eligibility}</dd>
            </div>
          )}
          <div className="flex gap-2">
            <dt className="w-[86px] shrink-0 text-muted-foreground">Mode</dt>
            <dd>
              {event.event_mode ? MODE_LABELS[event.event_mode] : 'Not specified'}
              {event.location ? ` · ${event.location}` : ''}
            </dd>
          </div>
          {event.application_deadline && (
            <div className="flex gap-2">
              <dt className="w-[86px] shrink-0 text-muted-foreground">Listed</dt>
              <dd>{shortDate(event.published_at || event.created_at)}</dd>
            </div>
          )}
        </dl>

        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <Link to={`/events/${event.id}`}>
            <Button size="sm">View details</Button>
          </Link>
          {event.registration_url && (
            <a href={event.registration_url} target="_blank" rel="noopener noreferrer">
              <Button size="sm" variant="outline">
                Official link
              </Button>
            </a>
          )}
          {event.qr_code_path && (
            <a href={`/events/${event.id}`} className="ml-auto flex items-center gap-1.5" aria-label="Open event for QR code">
              <img src={eventQrUrl(event.id)} alt="Event QR code" className="h-10 w-10 border border-line bg-white p-0.5" loading="lazy" />
              <span className="text-[11.5px] font-medium text-muted-foreground">QR</span>
            </a>
          )}
        </div>
      </div>
    </article>
  );
}
