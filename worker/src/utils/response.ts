import type { Context } from 'hono';
import { logAudit } from '../services/audit';

const DENIED_CODES = new Set(['FORBIDDEN', 'ADMIN_ONLY', 'PROTECTED_ACCOUNT', 'NOT_APPROVER', 'SELF_CHANGE']);

export function errorResponse(c: Context, status: number, code: string, message: string) {
  if (status === 403 && DENIED_CODES.has(code)) {
    const ctx = c as unknown as { get: (key: string) => unknown; req: { path: string } };
    const actor = ctx.get('authUser') as { id?: string } | undefined;
    if (actor?.id) {
      const log = logAudit(
        c as never,
        actor.id,
        'ACCESS_DENIED',
        'access',
        `${ctx.req.path}`,
        null,
        { status: 'failed', code, message },
        '',
        { permissionResult: `Denied (${code})`, error: message, targetLabel: ctx.req.path }
      ).catch(() => undefined);
      try {
        c.executionCtx.waitUntil(log);
      } catch {
        // No execution context (for example in a unit test): the insert still runs.
      }
    }
  }
  return c.json({ error: { code, message } }, status as 200);
}

export class ConflictError extends Error {
  constructor(message = 'Version conflict. Please refresh and retry.') {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Resource not found.') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ForbiddenError extends Error {
  constructor(message = 'You do not have permission to perform this action.') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export class ValidationError extends Error {
  constructor(message = 'Invalid request payload.') {
    super(message);
    this.name = 'ValidationError';
  }
}

export function toStatus(code: string): number {
  if (code.startsWith('VERSION_MISMATCH') || code === '42P10') return 409;
  if (code === 'P0002' || code.includes('NOT_FOUND')) return 404;
  return 400;
}

export function isVersionMismatch(err: unknown): boolean {
  return err instanceof Error && (err.message.includes('VERSION_MISMATCH') || err.message.includes('40P01'));
}

export function mapSupabaseError(err: unknown): { status: number; code: string; message: string } {
  // Supabase errors are plain objects, not Error instances, so read .message from either.
  const msg = (err as { message?: string } | null)?.message ?? '';
  if (msg.includes('VERSION_MISMATCH')) {
    return { status: 409, code: 'VERSION_CONFLICT', message: 'This request was modified by someone else. Please refresh and try again.' };
  }
  if (msg.includes('DECISION_FINAL')) {
    return { status: 409, code: 'DECISION_FINAL', message: 'This decision is final and cannot be changed.' };
  }
  if (msg.includes('NOT_FOUND')) {
    return { status: 404, code: 'NOT_FOUND', message: 'The requested item does not exist.' };
  }
  if (msg.includes('unique')) {
    return { status: 409, code: 'DUPLICATE', message: 'This action was already recorded.' };
  }
  return { status: 500, code: 'INTERNAL', message: 'Something went wrong. Please try again.' };
}

export function requestId(c: Context): string {
  return c.get('requestId') || (crypto.randomUUID() as string);
}
