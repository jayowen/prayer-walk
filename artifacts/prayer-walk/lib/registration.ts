import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'prayer-walk-registration-status';

export type RegistrationStatus = 'registered' | 'skipped';

/** Returns the persisted registration status, or null when never shown. */
export async function getRegistrationStatus(): Promise<RegistrationStatus | null> {
  try {
    const value = await AsyncStorage.getItem(KEY);
    return value === 'registered' || value === 'skipped' ? value : null;
  } catch {
    return null;
  }
}

/** Clears the registration status so the registration screen shows again. */
export async function clearRegistrationStatus(): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // Non-fatal.
  }
}

/** Marks the registration screen as completed (or skipped) so it only shows once. */
export async function markRegistrationDone(status: RegistrationStatus): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, status);
  } catch {
    // Non-fatal: the worst case is the form is shown again next launch.
  }
}
