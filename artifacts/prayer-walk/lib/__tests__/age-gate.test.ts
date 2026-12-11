import { describe, it, expect, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));

import {
  MINIMUM_PROFILE_AGE,
  birthDateInputToIso,
  checkBirthDateInput,
  formatBirthDateInput,
  isUnderageError,
} from '../age-gate';

describe('birth date input', () => {
  it('adds slashes while typing and caps at 8 digits', () => {
    expect(formatBirthDateInput('0')).toBe('0');
    expect(formatBirthDateInput('031')).toBe('03/1');
    expect(formatBirthDateInput('03152')).toBe('03/15/2');
    expect(formatBirthDateInput('0315199012')).toBe('03/15/1990');
  });

  it('converts to ISO only for real dates', () => {
    expect(birthDateInputToIso('03/15/1990')).toBe('1990-03-15');
    expect(birthDateInputToIso('02/30/1990')).toBeNull();
    expect(birthDateInputToIso('3/15/1990')).toBeNull();
  });

  it('checks the minimum age against the local date', () => {
    const now = new Date();
    const mmdd = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}`;
    expect(checkBirthDateInput(`${mmdd}/${now.getFullYear() - MINIMUM_PROFILE_AGE}`)).toEqual({
      ok: true,
      iso: `${now.getFullYear() - MINIMUM_PROFILE_AGE}-${mmdd.replace('/', '-')}`,
    });
    expect(checkBirthDateInput(`${mmdd}/${now.getFullYear() - MINIMUM_PROFILE_AGE + 1}`)).toEqual({
      ok: false,
      reason: 'underage',
    });
    expect(checkBirthDateInput('')).toEqual({ ok: false, reason: 'empty' });
    expect(checkBirthDateInput('13/01/1990')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('treats only a 403 as the server refusing the age', () => {
    expect(isUnderageError({ status: 403 })).toBe(true);
    expect(isUnderageError({ status: 400 })).toBe(false);
    expect(isUnderageError(new Error('x'))).toBe(false);
  });
});
