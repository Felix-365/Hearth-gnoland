import { afterEach, describe, expect, it, vi } from "vitest";
import { readNumber, readVault } from "./gno";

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
            ResponseBase: { Data: btoa(JSON.stringify(values)) },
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

  it("rejects malformed guardian data instead of treating it as empty", async () => {
    stubVaultQueries(true);

    await expect(readVault(owner)).rejects.toThrow("malformed guardian data");
  });
});
