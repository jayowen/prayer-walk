// customFetch request timeout: a hung request must fail as a temporary
// network error (status 0) so the walk outbox retries it later.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  customFetch,
  NetworkError,
  ApiError,
  DEFAULT_REQUEST_TIMEOUT_MS,
} from "../../../../lib/api-client-react/src/custom-fetch";

/** A fetch that never answers, but rejects when its signal aborts. */
function hangingFetch() {
  return vi.fn(
    (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
        });
      }),
  );
}

type FetchFailure = { name: string; status: number; timedOut?: boolean };

async function failure(p: Promise<unknown>): Promise<FetchFailure> {
  try {
    await p;
  } catch (e) {
    return e as FetchFailure;
  }
  throw new Error("expected the request to fail");
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("customFetch timeout", () => {
  it("defaults to about 25 seconds", () => {
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(25_000);
  });

  it("rejects a hung request with a status-0 NetworkError", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const pending = customFetch("https://api.example.test/walks", {
      method: "POST",
      body: "{}",
    });
    const assertion = expect(pending).rejects.toMatchObject({
      name: "NetworkError",
      status: 0,
      timedOut: true,
    });
    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS);
    await assertion;
  });

  it("wraps a plain network failure as status 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Network request failed");
      }),
    );
    const err = await failure(customFetch("https://api.example.test/x"));
    expect(err).toBeInstanceOf(NetworkError);
    expect(err.status).toBe(0);
    expect(err.timedOut).toBe(false);
  });

  it("keeps HTTP errors as ApiError with their status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("bad", {
            status: 422,
            headers: { "content-type": "text/plain" },
          }),
      ),
    );
    const err = await failure(customFetch("https://api.example.test/x"));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
  });

  it("rethrows a caller's own abort unchanged", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const controller = new AbortController();
    const pending = customFetch("https://api.example.test/x", {
      signal: controller.signal,
    });
    controller.abort();
    const err = await failure(pending);
    expect(err).not.toBeInstanceOf(NetworkError);
    expect(err.name).toBe("AbortError");
  });

  it("clears the timer after a successful response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response('{"ok":true}', {
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    await expect(customFetch("https://api.example.test/x")).resolves.toEqual({
      ok: true,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
