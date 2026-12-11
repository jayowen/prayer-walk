// Device id storage: Keychain first, one-time copy from an AsyncStorage
// key, and never a second id for the same install.
import { describe, it, expect, vi, beforeEach } from "vitest";

const KEY = "prayer-walk-device-id";

const asyncStore = new Map<string, string>();
const secureStore = new Map<string, string>();
let secureWriteFails = false;

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => asyncStore.get(k) ?? null,
    setItem: async (k: string, v: string) => void asyncStore.set(k, v),
    removeItem: async (k: string) => void asyncStore.delete(k),
  },
}));

vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK: 0,
  getItemAsync: async (k: string) => secureStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    if (secureWriteFails) throw new Error("keychain unavailable");
    secureStore.set(k, v);
  },
  deleteItemAsync: async (k: string) => void secureStore.delete(k),
}));

let uuidCounter = 0;
vi.mock("expo-crypto", () => ({
  randomUUID: () => `uuid-${++uuidCounter}`,
}));

const { getDeviceId, clearDeviceId, resetDeviceIdCacheForTests } =
  await import("../device-id");

beforeEach(() => {
  asyncStore.clear();
  secureStore.clear();
  secureWriteFails = false;
  uuidCounter = 0;
  resetDeviceIdCacheForTests();
});

describe("device id", () => {
  it("moves an existing AsyncStorage id into the Keychain once", async () => {
    asyncStore.set(KEY, "dev_existing-tester");

    expect(await getDeviceId()).toBe("dev_existing-tester");
    expect(secureStore.get(KEY)).toBe("dev_existing-tester");
    expect(asyncStore.has(KEY)).toBe(false);

    // Next launch reads the Keychain copy.
    resetDeviceIdCacheForTests();
    expect(await getDeviceId()).toBe("dev_existing-tester");
  });

  it("keeps the old id in AsyncStorage when the Keychain write fails", async () => {
    asyncStore.set(KEY, "dev_existing-tester");
    secureWriteFails = true;

    expect(await getDeviceId()).toBe("dev_existing-tester");
    expect(asyncStore.get(KEY)).toBe("dev_existing-tester");

    // A later launch with a working Keychain finishes the migration.
    secureWriteFails = false;
    resetDeviceIdCacheForTests();
    expect(await getDeviceId()).toBe("dev_existing-tester");
    expect(secureStore.get(KEY)).toBe("dev_existing-tester");
    expect(asyncStore.has(KEY)).toBe(false);
  });

  it("prefers the Keychain over a stale AsyncStorage value", async () => {
    secureStore.set(KEY, "dev_keychain");
    asyncStore.set(KEY, "dev_stale");
    expect(await getDeviceId()).toBe("dev_keychain");
  });

  it("mints one id for concurrent first-launch calls and stores it in the Keychain", async () => {
    const [a, b, c] = await Promise.all([
      getDeviceId(),
      getDeviceId(),
      getDeviceId(),
    ]);
    expect(a).toBe("dev_uuid-1");
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(secureStore.get(KEY)).toBe(a);
    expect(asyncStore.has(KEY)).toBe(false);
  });

  it("clearDeviceId wipes both stores so the next id is new", async () => {
    secureStore.set(KEY, "dev_old");
    asyncStore.set(KEY, "dev_older");
    await clearDeviceId();
    expect(secureStore.size + asyncStore.size).toBe(0);
    expect(await getDeviceId()).toBe("dev_uuid-1");
  });
});
