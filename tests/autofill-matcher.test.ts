import { describe, it, expect } from 'vitest';
import '../extension/matcher.js';

const classify = (attrs: Record<string, string>) =>
  (globalThis as unknown as { CIIEMatcher: { classifyAttrs: (a: Record<string, string>) => string | null } }).CIIEMatcher.classifyAttrs(attrs);

describe('autofill field matching', () => {
  it('matches the common applicant fields', () => {
    expect(classify({ type: 'text', name: 'fullName', label: 'Full name' })).toBe('name');
    expect(classify({ type: 'email' })).toBe('email');
    expect(classify({ type: 'tel', label: 'Mobile number' })).toBe('phone');
    expect(classify({ type: 'text', label: 'Registration number' })).toBe('studentId');
    expect(classify({ type: 'text', placeholder: 'Branch' })).toBe('dept');
  });

  it('never fills another team member or unrelated data', () => {
    expect(classify({ type: 'text', label: 'Team member 2 name' })).toBeNull();
    expect(classify({ type: 'text', label: 'Guardian name' })).toBeNull();
    expect(classify({ type: 'text', label: 'Company name' })).toBeNull();
    expect(classify({ type: 'password', name: 'password' })).toBeNull();
  });
});
