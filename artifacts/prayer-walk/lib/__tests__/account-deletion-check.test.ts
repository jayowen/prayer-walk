import { describe, it, expect } from 'vitest';
import { checkAccountDeleted } from '../account-deletion';

describe('checkAccountDeleted', () => {
  it('treats 404 and 410 as deleted', async () => {
    for (const status of [404, 410]) {
      const result = await checkAccountDeleted(async () => {
        throw Object.assign(new Error('gone'), { status });
      });
      expect(result).toBe('deleted');
    }
  });

  it('treats an empty profile as deleted', async () => {
    expect(
      await checkAccountDeleted(async () => ({ name: null, campusId: null, email: '', phoneNumber: null })),
    ).toBe('deleted');
    expect(await checkAccountDeleted(async () => null)).toBe('deleted');
  });

  it('reports an account that still has details as existing', async () => {
    expect(await checkAccountDeleted(async () => ({ name: 'Sam', campusId: 'beaches' }))).toBe('exists');
  });

  it('is unknown when the server cannot be reached', async () => {
    expect(
      await checkAccountDeleted(async () => {
        throw Object.assign(new TypeError('Network request failed'), { status: 0 });
      }),
    ).toBe('unknown');
    expect(
      await checkAccountDeleted(async () => {
        throw Object.assign(new Error('server'), { status: 500 });
      }),
    ).toBe('unknown');
  });
});
