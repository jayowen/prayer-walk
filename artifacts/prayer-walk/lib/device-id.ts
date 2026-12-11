import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

// Same key in both stores. SecureStore keys allow [A-Za-z0-9._-].
const KEY = "prayer-walk-device-id";
// AFTER_FIRST_UNLOCK so a request fired while the phone is locked (for example
// an outbox retry) can still read the id. Without THIS_DEVICE_ONLY the item
// moves to a new iPhone through an encrypted backup or device transfer.
const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

let cached: string | null = null;
// First launch fires several requests at once; share one lookup so they can
// never mint two different ids.
let pending: Promise<string> | null = null;

// The device id is the sole credential for this anonymous account, so it must
// come from a CSPRNG. The server accepts /^[A-Za-z0-9_-]{8,128}$/; a UUID
// with the 'dev_' prefix fits.
function makeId(): string {
  return "dev_" + Crypto.randomUUID();
}

/** Stable anonymous device identity, sent as the bearer token on every request. */
export async function getDeviceId(): Promise<string> {
  if (cached) return cached;
  pending ??= loadOrCreate().finally(() => {
    pending = null;
  });
  return pending;
}

async function readSecure(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(KEY, SECURE_OPTIONS);
  } catch {
    return null;
  }
}

async function writeSecure(id: string): Promise<boolean> {
  try {
    await SecureStore.setItemAsync(KEY, id, SECURE_OPTIONS);
    return true;
  } catch {
    return false;
  }
}

async function loadOrCreate(): Promise<string> {
  // 1. Keychain. It survives an app reinstall on iOS, so it wins.
  const secure = await readSecure();
  if (secure) {
    cached = secure;
    return secure;
  }

  // 2. An id kept in AsyncStorage (written when the Keychain was unavailable,
  // see step 3). Copy it into the Keychain so the account is kept. The
  // AsyncStorage copy is removed only after the Keychain write succeeds; if
  // that write fails, the next launch simply tries again.
  let legacy: string | null = null;
  try {
    legacy = await AsyncStorage.getItem(KEY);
  } catch {
    // Storage unreadable. Fall through and mint a new id (below).
  }
  if (legacy) {
    cached = legacy;
    if (await writeSecure(legacy)) {
      try {
        await AsyncStorage.removeItem(KEY);
      } catch {
        // Harmless: the Keychain copy is read first from now on.
      }
    }
    return legacy;
  }

  // 3. First launch.
  const id = makeId();
  // Cache before persisting so every request this session uses one identity
  // even if storage is failing. Tradeoff: if storage stays broken, the next
  // launch mints another id and this session's walks are orphaned under the
  // old one. That beats blocking the app, and it never splits a single
  // session across identities.
  cached = id;
  if (!(await writeSecure(id))) {
    // Keychain unavailable (for example on web): fall back to AsyncStorage.
    try {
      await AsyncStorage.setItem(KEY, id);
    } catch {
      // Non-fatal; see tradeoff above.
    }
  }
  return id;
}

/**
 * Clears the stored device identity (used after account deletion so the app
 * starts over with a fresh anonymous identity).
 */
export async function clearDeviceId(): Promise<void> {
  cached = null;
  pending = null;
  try {
    await SecureStore.deleteItemAsync(KEY, SECURE_OPTIONS);
  } catch {
    // Non-fatal: a fresh id will be generated on next use anyway.
  }
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // Non-fatal, as above.
  }
}

/** Test hook: forget the in-memory id so the next call re-reads storage. */
export function resetDeviceIdCacheForTests(): void {
  cached = null;
  pending = null;
}
