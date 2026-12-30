import { describe, it, expect } from 'vitest';
import {
  addDays,
  daysBetween,
  deliveryKey,
  istDate,
  normalizeIndianMobile,
  parseOffsets,
  reminderSmsText,
  reminderStage,
  retryDelayMs
} from '../worker/src/services/reminderPolicy';

describe('reminder offsets and stages', () => {
  it('parses configured offsets and falls back to 1,3,7 for bad input', () => {
    expect(parseOffsets('7, 1,3,3')).toEqual([1, 3, 7]);
    expect(parseOffsets('0,99,abc')).toEqual([1, 3, 7]);
    expect(parseOffsets(undefined)).toEqual([1, 3, 7]);
  });

  it('reminds only on configured days after the event ended', () => {
    expect(reminderStage('2026-12-29', '2026-12-30', [1, 3, 7])).toBe(1);
    expect(reminderStage('2026-12-29', '2027-01-01', [1, 3, 7])).toBe(3);
    expect(reminderStage('2026-12-29', '2026-12-31', [1, 3, 7])).toBeNull();
  });
});

describe('India time', () => {
  it('uses the IST calendar date, so 19:00 UTC is already the next day', () => {
    expect(istDate(new Date('2026-12-30T19:00:00Z'))).toBe('2026-12-31');
    expect(istDate(new Date('2026-12-30T17:00:00Z'))).toBe('2026-12-30');
  });

  it('does date arithmetic on calendar dates across month ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-12-28', '2027-01-02')).toBe(5);
  });
});

describe('mobile numbers', () => {
  it('accepts common Indian formats and returns E.164', () => {
    expect(normalizeIndianMobile('98765 43210')).toBe('+919876543210');
    expect(normalizeIndianMobile('+91-9876543210')).toBe('+919876543210');
    expect(normalizeIndianMobile('09876543210')).toBe('+919876543210');
    expect(normalizeIndianMobile('919876543210')).toBe('+919876543210');
  });

  it('rejects numbers that cannot receive an Indian mobile SMS', () => {
    expect(normalizeIndianMobile('12345678901')).toBeNull();
    expect(normalizeIndianMobile('5876543210')).toBeNull();
    expect(normalizeIndianMobile('987654321')).toBeNull();
    expect(normalizeIndianMobile('')).toBeNull();
    expect(normalizeIndianMobile(null)).toBeNull();
  });
});

describe('retries and messages', () => {
  it('backs off exponentially and caps at six hours', () => {
    expect(retryDelayMs(1)).toBe(60_000);
    expect(retryDelayMs(2)).toBe(120_000);
    expect(retryDelayMs(3)).toBe(240_000);
    expect(retryDelayMs(30)).toBe(6 * 60 * 60 * 1000);
  });

  it('renders the approved SMS wording and shortens long event names', () => {
    expect(reminderSmsText('Hackathon', 'https://portal.example')).toBe(
      'KL MDI&E: Your event Hackathon has been completed. Please upload your participation proof at https://portal.example.'
    );
    const long = reminderSmsText('A'.repeat(80), 'https://x');
    expect(long).toContain('…');
    expect(long.length).toBeLessThan(160);
  });

  it('keys each reminder per student, request, stage and channel', () => {
    expect(deliveryKey('r1', 's1', 1, 'email')).not.toBe(deliveryKey('r1', 's1', 3, 'email'));
    expect(deliveryKey('r1', 's1', 1, 'email')).not.toBe(deliveryKey('r1', 's2', 1, 'email'));
  });
});
