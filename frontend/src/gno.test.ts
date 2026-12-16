import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readNumber,
  readVault,
  verifyTransaction,
  waitForTransaction,
} from "./gno";

function aminoInteger(value: string) {
  return {
    T: { "@type": "/gno.PrimitiveType", value: "32" },
    V: { "@type": "/gno.StringValue", value },
  };
}

function aminoInt64(value: bigint) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigInt64(0, value, true);
  return {
    T: { "@type": "/gno.PrimitiveType", value: "1024" },
    N: btoa(String.fromCharCode(...bytes)),
  };
}

function aminoUint64(value: bigint) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return {
    T: { "@type": "/gno.PrimitiveType", value: "65536" },
    N: btoa(String.fromCharCode(...bytes)),
  };
}

function boolValue(value: boolean) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigInt64(0, value ? 1n : 0n, true);
  return {
    T: { "@type": "/gno.PrimitiveType", value: "4" },
    N: btoa(String.fromCharCode(...bytes)),
  };
}

function omittedZeroValue(type: string) {
  return { T: { "@type": "/gno.PrimitiveType", value: type } };
}

function stringValue(value: string) {
  return {
    T: { "@type": "/gno.PrimitiveType", value: "16" },
    V: { "@type": "/gno.StringValue", value },
  };
}

function queryValues(expression: string, malformedGuardians = false): unknown[] {
  if (expression.includes(".VaultExists(")) return [boolValue(true)];
  if (expression.includes(".VaultBalance(")) return [aminoInt64(25n)];
  if (expression.includes(".RecoveryThreshold(")) return [aminoInteger("2")];
  if (expression.includes(".VaultOwner(")) return [stringValue(owner)];
  if (expression.includes(".Guardians(")) {
    return [{
      T: { "@type": "/gno.SliceType" },
      V: malformedGuardians ? "invalid" : null,
    }];
  }
  if (expression.includes(".RecoveryStatus(")) {
    return [
      omittedZeroValue("4"),
      omittedZeroValue("1024"),
      omittedZeroValue("32"),
      stringValue(""),
      omittedZeroValue("4"),
      omittedZeroValue("4"),
      omittedZeroValue("4"),
      omittedZeroValue("4"),
    ];
  }
  throw new Error(`Unexpected query expression: ${expression}`);
}

function stubVaultQueries(malformedGuardians = false) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: unknown, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as {
        params: { data: string };
      };
      const values = queryValues(atob(request.params.data), malformedGuardians);
      return new Response(JSON.stringify({
        result: {
          response: {
            ResponseBase: { Data: btoa(JSON.stringify({ results: values })) },
          },
        },
      }), { status: 200 });
    }),
  );
}

const owner = `g1${"a".repeat(38)}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Gno Amino integer decoding", () => {
  it.each([
    ["positive", "42", 42],
    ["zero", "0", 0],
    ["negative", "-17", -17],
  ])("decodes %s int values represented by StringValue", (_name, text, expected) => {
    expect(readNumber(aminoInteger(text))).toBe(expected);
  });

  it("preserves little-endian N decoding for int64 values", () => {
    expect(readNumber(aminoInt64(-42n))).toBe(-42);
  });

  it("preserves unsigned little-endian N decoding", () => {
    expect(readNumber(aminoUint64(42n))).toBe(42);
  });

  it.each([
    undefined,
    {},
    { V: { "@type": "/gno.StringValue", value: "not-an-int" } },
    { V: { "@type": "/gno.StringValue", value: "9007199254740992" } },
    { T: { value: "16" }, N: aminoInt64(12n).N },
    { N: "not-base64!" },
  ])("rejects malformed or missing numeric data: %o", (value) => {
    expect(() => readNumber(value)).toThrow();
  });

  it("treats a nil guardian slice as an empty list", async () => {
    stubVaultQueries();
    const vault = await readVault(owner);

    expect(vault.owner).toBe(owner);
    expect(vault.threshold).toBe(2);
    expect(vault.guardians).toEqual([]);
  });

  it("reads qeval_json results from the live response envelope", async () => {
    stubVaultQueries();
    const vault = await readVault(owner);

    expect(vault.exists).toBe(true);
    expect(vault.balance).toBe(25);
  });

  it("rejects an unexpected qeval_json response shape", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({
        result: {
          response: {
            ResponseBase: { Data: btoa(JSON.stringify([])) },
          },
        },
      }), { status: 200 })),
    );

    await expect(readVault(owner)).rejects.toThrow(
      "Realm query returned an unexpected value.",
    );
  });

  it("decodes zero-valued recovery fields omitted by the live RPC response", async () => {
    stubVaultQueries();
    const vault = await readVault(owner);

    expect(vault.recovery).toEqual({
      pending: false,
      requestId: 0,
      approvalCount: 0,
      newOwner: "",
      canComplete: false,
      withdrawalsLocked: false,
      expired: false,
      cooldown: false,
    });
  });

  describe("Gno.land mainnet transaction verification", () => {
    const hash = "a".repeat(64);

    it("recognizes an indexed transaction that succeeded", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(JSON.stringify({
          result: {
            height: "123",
            tx_result: { code: 0 },
          },
        }), { status: 200 })),
      );

      await expect(verifyTransaction(hash)).resolves.toEqual({
        status: "confirmed",
        height: "123",
      });
    });

    it("accepts base64 Adena hashes and queries mainnet with the encoded hash bytes", async () => {
      const bytes = Uint8Array.from({ length: 32 }, (_, index) => index);
      const base64Hash = btoa(String.fromCharCode(...bytes));
      const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body)) as {
          params: { hash: string };
        };
        expect(request.params.hash).toBe(base64Hash);
        return new Response(JSON.stringify({
          result: { tx_result: { code: 0 } },
        }), { status: 200 });
      });
      vi.stubGlobal("fetch", fetchMock);

      await expect(verifyTransaction(base64Hash)).resolves.toMatchObject({
        status: "confirmed",
      });
    });

    it("recognizes an indexed transaction that failed on-chain", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(JSON.stringify({
          result: {
            height: "124",
            tx_result: { code: 7, log: "insufficient funds" },
          },
        }), { status: 200 })),
      );

      await expect(verifyTransaction(hash)).resolves.toEqual({
        status: "failed-on-chain",
        height: "124",
        message: "insufficient funds",
      });
    });

    it("falls back to block and block-results when mainnet transaction indexing is off", async () => {
      const txBytes = new TextEncoder().encode("test transaction");
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", txBytes));
      const txHash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      const encodedTx = btoa(String.fromCharCode(...txBytes));
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_input: unknown, init?: RequestInit) => {
          const request = JSON.parse(String(init?.body)) as { method: string };
          if (request.method === "tx") {
            return new Response(JSON.stringify({
              error: { message: "Could not find tx result" },
            }), { status: 200 });
          }
          if (request.method === "block") {
            return new Response(JSON.stringify({
              result: { block: { data: { txs: [encodedTx] } } },
            }), { status: 200 });
          }
          return new Response(JSON.stringify({
            result: {
              results: {
                deliver_tx: [{
                  ResponseBase: { Error: null },
                  GasWanted: "1",
                  GasUsed: "1",
                }],
              },
            },
          }), { status: 200 });
        }),
      );

      await expect(verifyTransaction(txHash, "321")).resolves.toEqual({
        status: "confirmed",
        height: undefined,
      });
    });

    it("reports unavailable verification rather than failing a possible submission", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("temporary network failure");
        }),
      );

      await expect(verifyTransaction(hash)).resolves.toMatchObject({
        status: "unavailable",
        message: "temporary network failure",
      });
    });

    it("retries unavailable and pending outcomes with bounded exponential backoff", async () => {
      const verify = vi.fn()
        .mockResolvedValueOnce({
          status: "unavailable" as const,
          message: "RPC temporarily unavailable",
        })
        .mockResolvedValueOnce({
          status: "pending" as const,
          message: "waiting",
        })
        .mockResolvedValueOnce({
          status: "confirmed" as const,
          height: "125",
        });
      let now = 0;
      const sleep = vi.fn(async (milliseconds: number) => {
        now += milliseconds;
      });

      await expect(
        waitForTransaction(hash, "125", {
          verify,
          sleep,
          now: () => now,
          initialIntervalMs: 1_000,
          maxIntervalMs: 8_000,
          maxDurationMs: 10_000,
        }),
      ).resolves.toEqual({ status: "confirmed", height: "125" });
      expect(verify).toHaveBeenCalledTimes(3);
      expect(sleep.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([1_000, 2_000]);
    });

    it("stops polling at the configured maximum period without treating timeout as failure", async () => {
      const verify = vi.fn().mockResolvedValue({
        status: "pending" as const,
        message: "still pending",
      });
      let now = 0;
      const sleep = vi.fn(async (milliseconds: number) => {
        now += milliseconds;
      });

      await expect(
        waitForTransaction(hash, undefined, {
          verify,
          sleep,
          now: () => now,
          initialIntervalMs: 1_000,
          maxIntervalMs: 2_000,
          maxDurationMs: 5_000,
        }),
      ).resolves.toMatchObject({
        status: "pending",
        message: expect.stringContaining("safety hold remains active"),
      });
      expect(verify).toHaveBeenCalledTimes(3);
    });

    it("cancels polling when its signal is aborted", async () => {
      const controller = new AbortController();
      const verify = vi.fn().mockResolvedValue({
        status: "pending" as const,
        message: "still pending",
      });
      const sleep = vi.fn(async () => controller.abort());

      await expect(
        waitForTransaction(hash, undefined, {
          verify,
          sleep,
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(verify).toHaveBeenCalledOnce();
    });
  });

  it("rejects malformed guardian data instead of treating it as empty", async () => {
    stubVaultQueries(true);

    await expect(readVault(owner)).rejects.toThrow("malformed guardian data");
  });
});
