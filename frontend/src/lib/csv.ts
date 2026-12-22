// Small CSV reader for event imports. Handles quoted cells, commas and newlines.

export interface EventCsvColumn {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
}

export const EVENT_CSV_COLUMNS: EventCsvColumn[] = [
  { key: 'title', label: 'Title', required: true, aliases: ['title', 'eventname', 'event', 'name'] },
  { key: 'organisation', label: 'Organisation', required: true, aliases: ['organisation', 'organization', 'org', 'organiser', 'organizer', 'host'] },
  { key: 'category', label: 'Category', required: true, aliases: ['category', 'type'] },
  { key: 'description', label: 'Description', required: true, aliases: ['description', 'details', 'about'] },
  { key: 'shortDescription', label: 'Short description', aliases: ['shortdescription', 'summary', 'tagline'] },
  { key: 'eligibility', label: 'Eligibility', aliases: ['eligibility', 'eligible', 'whocanapply'] },
  { key: 'location', label: 'Location', aliases: ['location', 'venue', 'place'] },
  { key: 'eventMode', label: 'Mode', aliases: ['eventmode', 'mode', 'format'] },
  { key: 'applicationDeadline', label: 'Application deadline', aliases: ['applicationdeadline', 'deadline', 'lastdate', 'closingdate'] },
  { key: 'timezone', label: 'Timezone', aliases: ['timezone', 'tz'] },
  { key: 'registrationUrl', label: 'Registration URL', aliases: ['registrationurl', 'registrationlink', 'applylink', 'applyurl', 'link'] },
  { key: 'officialWebsite', label: 'Official website', aliases: ['officialwebsite', 'website', 'url', 'site'] },
  { key: 'benefits', label: 'Benefits / funding', aliases: ['benefits', 'funding', 'support', 'prize'] },
  { key: 'importantDates', label: 'Important dates', aliases: ['importantdates', 'dates', 'schedule'] },
  { key: 'requiredDocuments', label: 'Required documents', aliases: ['requireddocuments', 'documents'] },
  { key: 'contactInfo', label: 'Contact', aliases: ['contactinfo', 'contact', 'email', 'phone'] }
];

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row.map((c) => c.trim()));
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row.map((c) => c.trim()));
  return rows;
}

export interface ParsedCsv {
  headers: string[];
  rows: Array<Record<string, string>>;
  mappedHeaders: Array<string | null>;
}

/** Map CSV headers to event fields and return rows keyed by field name. */
export function parseEventCsv(text: string): ParsedCsv {
  const table = parseCsv(text);
  if (table.length === 0) return { headers: [], rows: [], mappedHeaders: [] };
  const headers = table[0];
  const mappedHeaders = headers.map((header) => {
    const n = norm(header);
    const column = EVENT_CSV_COLUMNS.find((col) => col.aliases.some((alias) => norm(alias) === n));
    return column ? column.key : null;
  });
  const rows = table.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    mappedHeaders.forEach((key, index) => {
      if (key) record[key] = (cells[index] ?? '').trim();
    });
    return record;
  });
  return { headers, rows, mappedHeaders };
}

/** Build a downloadable CSV template with the supported columns. */
export function eventCsvTemplate(): string {
  const header = EVENT_CSV_COLUMNS.map((c) => c.label).join(',');
  const example = EVENT_CSV_COLUMNS.map((c) => {
    switch (c.key) {
      case 'title':
        return '"Example Innovation Challenge 2027"';
      case 'organisation':
        return '"Example Foundation"';
      case 'category':
        return '"National Incubator"';
      case 'description':
        return '"Describe the opportunity in full. At least ten characters."';
      case 'applicationDeadline':
        return '"2027-03-30T18:00:00+05:30"';
      case 'eventMode':
        return '"online"';
      case 'registrationUrl':
      case 'officialWebsite':
        return '"https://example.org/apply"';
      case 'timezone':
        return '"Asia/Kolkata"';
      default:
        return '""';
    }
  });
  return `${header}\n${example.join(',')}\n`;
}

/** Prepare a CSV row for the Worker: empty strings become null, dates become ISO. */
export function csvRowToPayload(row: Record<string, string>): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const key of Object.keys(row)) {
    const value = (row[key] ?? '').trim();
    if (!value) {
      payload[key] = null;
      continue;
    }
    if (key === 'applicationDeadline') {
      const raw = value;
      const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
      const date = new Date(dateOnly ? `${raw}T23:59:00+05:30` : raw);
      payload[key] = Number.isNaN(date.getTime()) ? raw : date.toISOString();
    } else if (key === 'eventMode') {
      const lower = value.toLowerCase();
      payload[key] = ['online', 'offline', 'hybrid'].includes(lower) ? lower : value;
    } else {
      payload[key] = value;
    }
  }
  return payload;
}

/** Client-side check that mirrors the Worker rules, for the preview table. */
export function csvRowErrors(row: Record<string, string>): string[] {
  const errors: string[] = [];
  const title = (row.title ?? '').trim();
  const org = (row.organisation ?? '').trim();
  const category = (row.category ?? '').trim();
  const description = (row.description ?? '').trim();
  if (title.length < 3) errors.push('title: needs at least 3 characters');
  if (org.length < 2) errors.push('organisation: required');
  if (category.length < 2) errors.push('category: required');
  if (description.length < 10) errors.push('description: needs at least 10 characters');

  const mode = (row.eventMode ?? '').trim().toLowerCase();
  if (mode && !['online', 'offline', 'hybrid'].includes(mode)) errors.push('eventMode: use online, offline or hybrid');

  for (const [key, label] of [
    ['registrationUrl', 'registrationUrl'],
    ['officialWebsite', 'officialWebsite']
  ] as const) {
    const value = (row[key] ?? '').trim();
    if (value) {
      try {
        const u = new URL(value);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
      } catch {
        errors.push(`${label}: enter a full link starting with http:// or https://`);
      }
    }
  }

  const deadline = (row.applicationDeadline ?? '').trim();
  if (deadline) {
    const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(deadline) ? `${deadline}T23:59:00+05:30` : deadline);
    if (Number.isNaN(date.getTime())) errors.push('applicationDeadline: use YYYY-MM-DD or a full date-time');
  }
  return errors;
}
