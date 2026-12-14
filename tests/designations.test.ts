import { describe, it, expect } from 'vitest';
import { designationKey } from '../worker/src/services/designations';

describe('designation duplicates', () => {
  it('treats case, spaces and underscores as the same designation', () => {
    expect(designationKey('Assistant Professor')).toBe(designationKey('assistant_professor'));
    expect(designationKey('  ASSISTANT   professor ')).toBe(designationKey('assistant_professor'));
  });

  it('keeps different designations apart', () => {
    expect(designationKey('Deputy HOD')).not.toBe(designationKey('HOD'));
  });
});
