// After a delete-account request fails or times out, the server may still
// have deleted the account (the response was lost). Ask before resuming
// uploads, so a queued walk is never re-created under a deleted account.

export type DeletionCheck = 'deleted' | 'exists' | 'unknown';

interface ProfileLike {
  name?: string | null;
  campusId?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  zipCode?: string | null;
}

function statusOf(err: unknown): number {
  return err && typeof err === 'object' && 'status' in err
    ? Number((err as { status: unknown }).status) || 0
    : 0;
}

/**
 * 'deleted' when GET /users/me says the account is gone: a 404/410, or an
 * empty profile (the server creates a blank record for an unknown device).
 * 'exists' when it returns the member's details. 'unknown' when the server
 * can't be reached, so the caller should keep uploads stopped.
 */
export async function checkAccountDeleted(
  getCurrentUser: () => Promise<ProfileLike | null | undefined>,
): Promise<DeletionCheck> {
  try {
    const me = await getCurrentUser();
    if (!me) return 'deleted';
    const hasDetails = [me.name, me.campusId, me.email, me.phoneNumber, me.zipCode].some(
      (v) => typeof v === 'string' && v.trim().length > 0,
    );
    return hasDetails ? 'exists' : 'deleted';
  } catch (err) {
    const status = statusOf(err);
    if (status === 404 || status === 410) return 'deleted';
    return 'unknown';
  }
}
