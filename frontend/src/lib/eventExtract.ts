// Best-effort text extraction from an event poster or PDF. It only fills the
// review form; nothing is saved or published until an administrator confirms.
// Image posters without a text layer need manual entry.

export const EVENT_FORM_FIELDS = [
  'title',
  'organisation',
  'category',
  'shortDescription',
  'description',
  'eligibility',
  'location',
  'eventMode',
  'applicationDeadline',
  'timezone',
  'registrationUrl',
  'officialWebsite',
  'benefits',
  'importantDates',
  'requiredDocuments',
  'contactInfo'
] as const;

export type EventFormField = (typeof EVENT_FORM_FIELDS)[number];

export interface ExtractedEvent {
  fields: Partial<Record<EventFormField, string>>;
  found: EventFormField[];
  missing: EventFormField[];
  rawText: string;
  note: string;
}

const MONTHS: Record<string, string> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12'
};

const OFFSETS: Record<string, string> = {
  IST: '+05:30',
  UTC: '+00:00',
  GMT: '+00:00',
  JST: '+09:00',
  ET: '-05:00',
  EST: '-05:00',
  PT: '-08:00',
  PST: '-08:00',
  CET: '+01:00',
  BST: '+01:00',
  SGT: '+08:00'
};

async function extractPdfText(file: File): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];
  const maxPages = Math.min(doc.numPages, 12);
  for (let p = 1; p <= maxPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let line = '';
    let lastY: number | null = null;
    for (const raw of content.items) {
      const item = raw as { str?: string; transform?: number[]; hasEOL?: boolean };
      if (!item.str) continue;
      const y = item.transform ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) {
        if (line.trim()) lines.push(line.trim());
        line = '';
      }
      line += `${item.str}  `;
      if (item.hasEOL) {
        if (line.trim()) lines.push(line.trim());
        line = '';
      }
      lastY = y;
    }
    if (line.trim()) lines.push(line.trim());
    pages.push(lines.join('\n'));
  }
  return pages.join('\n\n');
}

const LABEL_RE =
  /^(ELIGIBILITY|FUNDING|SUPPORT|GRANT|APPLICATION|FOCUS|HOST|LOCATION|LOCATIONS|BATCH|FORMAT|BENEFITS|ABOUT|DEADLINE|IMPORTANT|HOW TO APPLY|INVESTMENT|AWARD|PRIZE|OVERVIEW|DETAILS|REQUIREMENTS|SECTORS|TRACK|SCHEDULE|STATUS|STAGE|PROGRAMME|PROGRAM)/i;

function isUpperLine(line: string): boolean {
  const letters = line.replace(/[^A-Za-z]/g, '');
  if (letters.length < 3) return false;
  const upper = line.replace(/[^A-Z]/g, '');
  return upper.length / letters.length > 0.75;
}

function linesAfter(lines: string[], labelPattern: RegExp, maxLines = 2): string {
  const index = lines.findIndex((l) => labelPattern.test(l));
  if (index < 0) return '';
  const out: string[] = [];
  for (let i = index + 1; i < lines.length && out.length < maxLines; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    if (LABEL_RE.test(l) && isUpperLine(l)) break;
    if (/scan qr|verified november/i.test(l)) break;
    out.push(l.replace(/\s{3,}/g, ' | '));
  }
  return out.join(' ').replace(/\s+/g, ' ').trim().slice(0, 800);
}

function parseDeadline(lines: string[]): { deadline: string | null; dates: string[] } {
  const dates: string[] = [];
  let deadline: string | null = null;
  const dateRe = /(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/i;
  const deadlineLineRe = /(deadline|apply by|last date|closing date|applications? close)/i;

  for (const line of lines) {
    const clean = line.replace(/\s+/g, ' ').trim();
    const match = dateRe.exec(clean);
    if (!match) continue;
    if (deadlineLineRe.test(clean) || /\b(application|apply|closing)\b/i.test(clean)) {
      dates.push(clean.slice(0, 220));
    }
    if (!deadline && deadlineLineRe.test(clean)) {
      const day = match[1].padStart(2, '0');
      const month = MONTHS[match[2].toLowerCase()];
      const year = match[3];
      const timeMatch = /(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i.exec(clean.slice(match.index + match[0].length));
      const zoneMatch = /\b(IST|UTC|GMT|JST|ET|EST|PT|PST|CET|BST|SGT)\b/.exec(clean);
      if (timeMatch && timeMatch[3] && OFFSETS[(zoneMatch?.[1] || 'IST').toUpperCase()]) {
        let hour = parseInt(timeMatch[1], 10);
        const minute = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
        const ampm = timeMatch[3].toUpperCase();
        if (ampm === 'PM' && hour < 12) hour += 12;
        if (ampm === 'AM' && hour === 12) hour = 0;
        const hh = String(hour).padStart(2, '0');
        const mm = String(minute).padStart(2, '0');
        const offset = OFFSETS[(zoneMatch?.[1] || 'IST').toUpperCase()];
        const iso = `${year}-${month}-${day}T${hh}:${mm}:00${offset}`;
        if (!Number.isNaN(new Date(iso).getTime())) deadline = iso;
      }
    }
  }
  return { deadline, dates: [...new Set(dates)].slice(0, 4) };
}

function parseTitleAndOrg(lines: string[]): { title: string; organisation: string } {
  const clean = lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  // Drop the very first section header line, which is usually all capitals.
  let start = 0;
  while (start < clean.length && start < 3 && isUpperLine(clean[start])) start++;

  let title = '';
  for (let i = start; i < Math.min(clean.length, start + 10); i++) {
    const line = clean[i];
    if (/^https?:\/\//i.test(line)) continue;
    if (LABEL_RE.test(line)) continue;
    if (line.length < 6 || line.length > 160) continue;
    if (isUpperLine(line)) continue;
    if (/scan qr|verified|deadline|eligibility/i.test(line)) continue;
    title = line;
    break;
  }

  const orgKeywords =
    /(foundation|university|government|institute|incubator|network|fund|programme|program|google|society|hub|centre|center|aayog|ministry|tokyo|council|association|ventures?|capital)/i;
  let organisation = '';
  for (let i = 0; i < Math.min(clean.length, start + 14); i++) {
    const line = clean[i];
    if (line === title) continue;
    if (/^https?:\/\//i.test(line)) continue;
    if (/scan qr|verified/i.test(line)) continue;
    if (line.length < 6 || line.length > 180) continue;
    if (isUpperLine(line) && !/[a-z]/.test(line)) continue;
    if (orgKeywords.test(line)) {
      organisation = line;
      break;
    }
  }
  return { title, organisation };
}

function parseCategory(text: string): string {
  if (/pitch\s*contest/i.test(text)) return 'Global Pitch Contest';
  if (/angel\s*investor/i.test(text)) return 'Angel Investor Network';
  if (/venture\s*capital/i.test(text)) return 'Venture Capital';
  if (/accelerator/i.test(text)) return 'Global Accelerator & Seed Fund';
  if (/incubator|incubation/i.test(text)) return 'National Incubator';
  if (/hackathon/i.test(text)) return 'Hackathon';
  if (/conference|summit/i.test(text)) return 'Conference';
  if (/scholarship|fellowship/i.test(text)) return 'Scholarship / Fellowship';
  return '';
}

function parseMode(text: string): string {
  if (/\bhybrid\b/i.test(text)) return 'hybrid';
  if (/\b(online|virtual|remote|webinar)\b/i.test(text)) return 'online';
  if (/\b(in[- ]person|on[- ]site|offline)\b/i.test(text)) return 'offline';
  return '';
}

export async function extractEventFromPdf(file: File): Promise<ExtractedEvent> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const rawText = await extractPdfText(file);
    const lines = rawText.split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const flat = lines.join('\n');
    const fields: Partial<Record<EventFormField, string>> = {};

    const { title, organisation } = parseTitleAndOrg(lines);
    if (title) fields.title = title;
    if (organisation) fields.organisation = organisation;

    const category = parseCategory(flat);
    if (category) fields.category = category;

    const urls = [...new Set((flat.match(/https?:\/\/[^\s"'<>)]+/g) || []).map((u) => u.replace(/[.,;]+$/, '')))];
    if (urls[0]) fields.registrationUrl = urls[0];
    if (urls[1]) fields.officialWebsite = urls[1];
    else if (urls[0]) fields.officialWebsite = urls[0];

    const eligibility = linesAfter(lines, /ELIGIBILITY/i, 3);
    if (eligibility) fields.eligibility = eligibility;

    const benefits = linesAfter(lines, /(FUNDING|SUPPORT PROVIDED|GRANT|BENEFITS|PRIZE|AWARD|INVESTMENT TIERS)/i, 3);
    if (benefits) fields.benefits = benefits;

    const location = linesAfter(lines, /(HOST INSTITUTION|LOCATIONS?|VENUE)/i, 2);
    if (location) fields.location = location.replace(/\s*\|\s*/g, ' ');

    const mode = parseMode(flat);
    if (mode) fields.eventMode = mode;

    const { deadline, dates } = parseDeadline(lines);
    if (deadline) {
      fields.applicationDeadline = deadline;
      if (/\+05:30$/.test(deadline)) fields.timezone = 'Asia/Kolkata';
      else if (/\+09:00$/.test(deadline)) fields.timezone = 'Asia/Tokyo';
      else if (/\+00:00$/.test(deadline)) fields.timezone = 'UTC';
    }
    const dateInfo = dates.join('; ') || linesAfter(lines, /(APPLICATION STATUS|APPLICATION PERIOD|BATCH SCHEDULE|IMPORTANT DATES|SCHEDULE|TIMELINE)/i, 2);
    if (dateInfo) fields.importantDates = dateInfo.slice(0, 800);

    const contact = [
      ...(flat.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []),
      ...(flat.match(/(?:\+91[-\s]?)?[6-9]\d{9}\b/g) || [])
    ];
    if (contact.length) fields.contactInfo = [...new Set(contact)].slice(0, 4).join(', ');

    const titleIndex = title ? lines.indexOf(title) : -1;
    if (titleIndex >= 0) {
      const descLines = lines
        .slice(titleIndex + 2, titleIndex + 9)
        .filter((l) => !LABEL_RE.test(l) && !/^https?:\/\//i.test(l) && !/scan qr|verified/i.test(l) && !isUpperLine(l));
      if (descLines.length) {
        const description = descLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 1500);
        if (description.length >= 10) {
          fields.description = description;
          fields.shortDescription = description.length > 180 ? `${description.slice(0, 177)}...` : description;
        }
      }
    }

    const found = EVENT_FORM_FIELDS.filter((key) => !!fields[key]);
    const missing = EVENT_FORM_FIELDS.filter((key) => !fields[key]);
    return {
      fields,
      found: [...found],
      missing: [...missing],
      rawText: rawText.slice(0, 12000),
      note: 'Details were read from the PDF text. Check every field before you save. Nothing is published automatically.'
    };
  }

  return {
    fields: {},
    found: [],
    missing: [...EVENT_FORM_FIELDS],
    rawText: '',
    note: 'This file has no text layer. Image posters need manual entry. Fill the form from the poster and check every field.'
  };
}
