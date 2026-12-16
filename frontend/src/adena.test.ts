import { afterEach, describe, expect, it, vi } from "vitest";
import {
  connectAdena,
  sendRealmCall,
  subscribeAdenaChanges,
  type AdenaProvider,
} from "./adena";
import { config } from "./config";

const address = `g1${"a".repeat(38)}`;
const accountData = {
  address,
  chainId: config.chainId,
  status: "ACTIVE" as const,
};
const networkData = {
  chainId: config.chainId,
  networkName: "Gno.land mainnet",
  rpcUrl: "https://rpc.gno.land:443",
};

function success<T>(data: T) {
  return { status: "success" as const, code: 0, data };
}

function provider(overrides: Partial<AdenaProvider> = {}): AdenaProvider {
  return {
    AddEstablish: vi.fn().mockResolvedValue(success({})),
    GetAccount: vi.fn().mockResolvedValue(success(accountData)),
    GetNetwork: vi.fn().mockResolvedValue(success(networkData)),
    DoContract: vi.fn().mockResolvedValue(
      success({
        hash: "a".repeat(64),
        height: "123",
        check_tx: { ResponseBase: { Error: null } },
        deliver_tx: { ResponseBase: { Error: null } },
      }),
    ),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Adena response envelopes", () => {
  it("uses the configured Gno.land mainnet endpoint and package", () => {
    expect(config.chainId).toBe("gnoland-1");
    expect(config.rpcUrl).toBe("https://rpc.gno.land:443");
    expect(config.gnowebUrl).toBe("https://gno.land");
    expect(config.realmUrl).toBe(
      "https://gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth",
    );
    expect(config.realmPath).toBe(
      "gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth",
    );
    expect(networkData).toEqual({
      chainId: "gnoland-1",
      networkName: "Gno.land mainnet",
      rpcUrl: "https://rpc.gno.land:443",
    });
  });

  it("unwraps connection, account, and network response data", async () => {
    const diagnosticLog = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const adena = provider();
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).resolves.toEqual({
      account: { address, chainId: config.chainId },
      network: networkData,
    });
    expect(adena.AddEstablish).toHaveBeenCalledWith("Hearth", [config.chainId]);
    expect(diagnosticLog).not.toHaveBeenCalledWith(
      "[Hearth Adena diagnostic]",
      expect.objectContaining({ event: "provider returned" }),
    );
  });

  it("continues when Adena reports that this site is already connected", async () => {
    const adena = provider({
      AddEstablish: vi.fn().mockResolvedValue({
        status: "failure",
        code: 4001,
        type: "ALREADY_CONNECTED",
        message: "The account is already connected to this website.",
      }),
    });
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).resolves.toEqual({
      account: { address, chainId: config.chainId },
      network: networkData,
    });
    expect(vi.mocked(adena.AddEstablish).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(adena.GetAccount).mock.invocationCallOrder[0],
    );
    expect(vi.mocked(adena.AddEstablish).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(adena.GetNetwork).mock.invocationCallOrder[0],
    );
  });

  it("rejects a connection when Adena reports a different active network", async () => {
    const adena = provider({
      GetNetwork: vi.fn().mockResolvedValue(success({
        ...networkData,
        chainId: "onyx-1",
        networkName: "Onyx Testnet",
      })),
    });
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).rejects.toThrow(
      `Select ${config.networkName} (${config.chainId}) in Adena before continuing.`,
    );
    expect(adena.AddEstablish).toHaveBeenCalledTimes(1);
    expect(adena.GetAccount).toHaveBeenCalledTimes(1);
    expect(adena.GetNetwork).toHaveBeenCalledTimes(1);
  });

  it("times out an unresponsive connection and clears its timer", async () => {
    vi.useFakeTimers();
    const diagnosticLog = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const adena = provider({
      AddEstablish: vi.fn().mockReturnValue(new Promise(() => undefined)),
    });
    vi.stubGlobal("window", { adena });
    const attempt = connectAdena();
    const timeoutExpectation = expect(attempt).rejects.toThrow(
      "Adena did not respond within 30 seconds.",
    );

    await vi.advanceTimersByTimeAsync(30_000);
    await timeoutExpectation;

    expect(vi.getTimerCount()).toBe(0);
    expect(adena.AddEstablish).toHaveBeenCalledTimes(1);
    expect(adena.GetAccount).not.toHaveBeenCalled();
    expect(adena.GetNetwork).not.toHaveBeenCalled();
    expect(diagnosticLog).toHaveBeenCalledWith(
      "[Hearth Adena diagnostic]",
      expect.objectContaining({
        event: "timed out",
        phase: "AddEstablish",
        timeoutMs: 30_000,
      }),
    );
  });

  it("shares an active request instead of issuing duplicate connection calls", async () => {
    vi.useFakeTimers();
    const diagnosticLog = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const adena = provider({
      AddEstablish: vi.fn().mockReturnValue(new Promise(() => undefined)),
    });
    vi.stubGlobal("window", { adena });
    const firstAttempt = connectAdena();
    const secondAttempt = connectAdena();
    const timeoutExpectation = expect(firstAttempt).rejects.toThrow(
      "Adena did not respond within 30 seconds.",
    );

    expect(secondAttempt).toBe(firstAttempt);
    expect(adena.AddEstablish).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    await timeoutExpectation;
    expect(vi.getTimerCount()).toBe(0);
    expect(diagnosticLog).toHaveBeenCalledTimes(2);
    expect(diagnosticLog).toHaveBeenCalledWith(
      "[Hearth Adena diagnostic]",
      expect.objectContaining({ event: "AddEstablish requested", providerCallCount: 1 }),
    );
  });

  it("ignores a late AddEstablish response after timeout and allows a fresh attempt", async () => {
    vi.useFakeTimers();
    let resolveLateResponse: ((response: ReturnType<typeof success>) => void) | undefined;
    const lateResponse = new Promise<ReturnType<typeof success>>((resolve) => {
      resolveLateResponse = resolve;
    });
    const adena = provider({
      AddEstablish: vi.fn()
        .mockReturnValueOnce(lateResponse)
        .mockResolvedValueOnce(success({})),
    });
    vi.stubGlobal("window", { adena });
    const firstAttempt = connectAdena();
    const timeoutExpectation = expect(firstAttempt).rejects.toThrow(
      "Adena did not respond within 30 seconds.",
    );

    await vi.advanceTimersByTimeAsync(30_000);
    await timeoutExpectation;
    await expect(connectAdena()).resolves.toEqual({
      account: { address, chainId: config.chainId },
      network: networkData,
    });
    resolveLateResponse?.(success({}));
    await Promise.resolve();

    expect(adena.AddEstablish).toHaveBeenCalledTimes(2);
    expect(adena.GetAccount).toHaveBeenCalledTimes(1);
    expect(adena.GetNetwork).toHaveBeenCalledTimes(1);
  });

  it("surfaces Adena's unexpected connection error without querying state", async () => {
    const diagnosticLog = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const privateKey = "b".repeat(64);
    const seedPhrase = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";
    const adena = provider({
      AddEstablish: vi.fn().mockResolvedValue({
        status: "failure",
        code: 9000,
        type: "UNEXPECTED_ERROR",
        message: "Adena has encountered an unexpected error.",
        data: {
          error: {
            message: "Connection storage failed.",
            privateKey,
            seedPhrase,
          },
          accountAddress: address,
          balance: "1ugnot",
        },
      }),
    });
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).rejects.toThrow(
      "Adena connection failed (status: failure, code: 9000, type: UNEXPECTED_ERROR); " +
        "message: Adena has encountered an unexpected error.; data.error: message: Connection storage failed.",
    );
    expect(adena.GetAccount).not.toHaveBeenCalled();
    expect(adena.GetNetwork).not.toHaveBeenCalled();
    expect(diagnosticLog).toHaveBeenCalledWith(
      "[Hearth Adena diagnostic]",
      expect.objectContaining({
        event: "provider returned",
        phase: "AddEstablish",
        envelope: {
          status: "failure",
          code: 9000,
          type: "UNEXPECTED_ERROR",
          message: "Adena has encountered an unexpected error.",
          data: {
            error: {
              message: "Connection storage failed.",
              privateKey: "[redacted sensitive field]",
              seedPhrase: "[redacted sensitive field]",
            },
            accountAddress: "[redacted sensitive field]",
            balance: "[redacted sensitive field]",
          },
        },
      }),
    );
    const loggedText = JSON.stringify(diagnosticLog.mock.calls);
    expect(loggedText).not.toContain(privateKey);
    expect(loggedText).not.toContain(seedPhrase);
    expect(loggedText).not.toContain(address);
  });

  it("captures all safe response fields and sanitizes circular and non-serializable values", async () => {
    const diagnosticLog = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const circular: Record<string, unknown> = { detail: "safe detail" };
    circular.self = circular;
    const providerError = new Error("Connection storage failed.");
    Object.defineProperty(providerError, "cause", {
      value: { message: "Underlying persistence failure." },
    });
    const failureResponse = {
      status: "failure",
      code: 9000,
      type: "UNEXPECTED_ERROR",
      message: "Adena has encountered an unexpected error.",
      requestId: "safe-request-id",
      optionalField: undefined,
      data: {
        error: providerError,
        circular,
        unsupported: () => undefined,
        largeInteger: 123n,
        privateKey: "sensitive",
      },
    };
    Object.defineProperty(failureResponse, "additionalField", {
      value: "non-enumerable but safe",
    });
    Object.defineProperty(failureResponse, "computedField", {
      get: () => {
        throw new Error("getter must not be evaluated");
      },
    });
    const adena = provider({
      AddEstablish: vi.fn().mockResolvedValue(failureResponse),
    });
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).rejects.toThrow("Adena connection failed");
    const returnedDiagnostic = diagnosticLog.mock.calls.find(
      ([, details]) =>
        typeof details === "object" &&
        details !== null &&
        "event" in details &&
        details.event === "provider returned",
    );
    expect(returnedDiagnostic).toBeDefined();
    const envelope = returnedDiagnostic?.[1].envelope;
    expect(envelope).toMatchObject({
      status: "failure",
      code: 9000,
      type: "UNEXPECTED_ERROR",
      requestId: "safe-request-id",
      additionalField: "non-enumerable but safe",
      computedField: "[accessor omitted]",
      optionalField: "[undefined]",
      data: {
        error: {
          name: "Error",
          message: "Connection storage failed.",
          cause: { message: "Underlying persistence failure." },
        },
        circular: {
          detail: "safe detail",
          self: "[circular data omitted]",
        },
        unsupported: "[function omitted]",
        largeInteger: "123n",
        privateKey: "[redacted sensitive field]",
      },
    });
  });

  it("records provider-thrown connection errors without logging sensitive details", async () => {
    const diagnosticLog = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const privateKey = "c".repeat(64);
    const adena = provider({
      AddEstablish: vi.fn().mockRejectedValue(
        new Error(`Wallet error for ${address}: ${privateKey}`),
      ),
    });
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).rejects.toThrow("Wallet error");
    expect(diagnosticLog).toHaveBeenCalledWith(
      "[Hearth Adena diagnostic]",
      expect.objectContaining({
        event: "provider threw",
        phase: "AddEstablish",
        error: {
          name: "Error",
          message: "Wallet error for [redacted address]: [redacted key-like value]",
        },
      }),
    );
    expect(JSON.stringify(diagnosticLog.mock.calls)).not.toContain(privateKey);
  });

  it("labels an Adena connection approval rejection distinctly", async () => {
    const adena = provider({
      AddEstablish: vi.fn().mockResolvedValue({
        status: "failure",
        code: 4000,
        type: "CONNECTION_REJECTED",
        message: "The connection request has been rejected by the user.",
      }),
    });
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).rejects.toThrow(
      "Adena connection failed (status: failure, code: 4000, type: CONNECTION_REJECTED); " +
        "message: Connection approval was rejected in Adena.; provider message: " +
        "The connection request has been rejected by the user.",
    );
    expect(adena.GetAccount).not.toHaveBeenCalled();
    expect(adena.GetNetwork).not.toHaveBeenCalled();
  });

  it("formats nested connection errors without exposing sensitive values", async () => {
    const secretPhrase = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";
    const privateKey = "a".repeat(64);
    const adena = provider({
      AddEstablish: vi.fn().mockResolvedValue({
        status: "failure",
        code: 9000,
        type: "UNEXPECTED_ERROR",
        message: `Failure for ${address}.`,
        data: {
          error: {
            code: "E_STORAGE",
            cause: {
              name: "StorageError",
              message: `Could not persist ${address}; ${privateKey}; ${secretPhrase}`,
            },
            accountAddress: address,
            privateKey,
          },
        },
      }),
    });
    vi.stubGlobal("window", { adena });

    let errorMessage = "";
    try {
      await connectAdena();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }

    expect(errorMessage).toContain("status: failure, code: 9000, type: UNEXPECTED_ERROR");
    expect(errorMessage).toContain("message: Failure for [redacted address].");
    expect(errorMessage).toContain("code: E_STORAGE");
    expect(errorMessage).toContain("name: StorageError");
    expect(errorMessage).toContain("[redacted address]");
    expect(errorMessage).toContain("[redacted key-like value]");
    expect(errorMessage).toContain("[redacted phrase]");
    expect(errorMessage).not.toContain(address);
    expect(errorMessage).not.toContain(privateKey);
    expect(errorMessage).not.toContain(secretPhrase);
  });

  it("formats Error instances in connection error data without including stack traces", async () => {
    const providerError = new Error("Connection persistence failed.");
    providerError.stack = "sensitive stack detail";
    const adena = provider({
      AddEstablish: vi.fn().mockResolvedValue({
        status: "failure",
        code: 9000,
        type: "UNEXPECTED_ERROR",
        message: "Adena has encountered an unexpected error.",
        data: { error: providerError },
      }),
    });
    vi.stubGlobal("window", { adena });

    let errorMessage = "";
    try {
      await connectAdena();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }

    expect(errorMessage).toContain(
      "data.error: name: Error; message: Connection persistence failed.",
    );
    expect(errorMessage).not.toContain("sensitive stack detail");
    expect(adena.AddEstablish).toHaveBeenCalledTimes(1);
    expect(adena.GetAccount).not.toHaveBeenCalled();
  });

  it("surfaces a rejected connection request", async () => {
    const adena = provider({
      AddEstablish: vi.fn().mockRejectedValue(new Error("User rejected the connection.")),
    });
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).rejects.toThrow("User rejected the connection.");
    expect(adena.GetAccount).not.toHaveBeenCalled();
  });

  it("rejects unsuccessful response envelopes", async () => {
    const adena = provider({
      AddEstablish: vi.fn().mockResolvedValue({
        status: "failure",
        code: 1001,
        message: "Connection request rejected.",
      }),
    });
    vi.stubGlobal("window", { adena });

    await expect(connectAdena()).rejects.toThrow("Connection request rejected.");
  });

  it("rejects unsuccessful account and network lookup envelopes", async () => {
    const accountError = provider({
      GetAccount: vi.fn().mockResolvedValue({
        status: "failure",
        code: 1100,
        message: "Account access denied.",
      }),
    });
    vi.stubGlobal("window", { adena: accountError });
    await expect(connectAdena()).rejects.toThrow("Account access denied.");

    const networkError = provider({
      GetNetwork: vi.fn().mockResolvedValue({
        status: "failure",
        code: 1101,
        message: "Network unavailable.",
      }),
    });
    vi.stubGlobal("window", { adena: networkError });
    await expect(connectAdena()).rejects.toThrow("Network unavailable.");
  });

  it("uses the connected caller and extracts Adena's snake_case commit result", async () => {
    const adena = provider();
    vi.stubGlobal("window", { adena });

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Deposit",
        [],
        "250ugnot",
      ),
    ).resolves.toEqual({
      status: "confirmed",
      hash: "a".repeat(64),
      height: "123",
    });

    expect(adena.DoContract).toHaveBeenCalledWith({
      messages: [{
        type: "/vm.m_call",
        value: {
          caller: address,
          send: "250ugnot",
          pkg_path: config.realmPath,
          func: "Deposit",
          args: [],
        },
      }],
      memo: "Hearth: Deposit",
      networkInfo: { chainId: config.chainId, rpcUrl: config.rpcUrl },
    });
  });

  it("pins submissions to the configured mainnet RPC and rejects a mismatched account chain", async () => {
    const adena = provider();
    vi.stubGlobal("window", { adena });
    const alternateWalletNetwork = {
      ...networkData,
      rpcUrl: "https://rpc.onyx.testnets.gno.land:443",
    };

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        alternateWalletNetwork,
        "CreateVault",
      ),
    ).resolves.toMatchObject({ status: "confirmed" });
    expect(adena.DoContract).toHaveBeenCalledWith(
      expect.objectContaining({
        networkInfo: { chainId: "gnoland-1", rpcUrl: "https://rpc.gno.land:443" },
      }),
    );

    await expect(
      sendRealmCall(
        { address, chainId: "onyx-1" },
        networkData,
        "CreateVault",
      ),
    ).resolves.toMatchObject({ status: "submission-failed" });
    expect(adena.DoContract).toHaveBeenCalledTimes(1);
  });

  it("recognizes a transaction with a failed delivery result", async () => {
    const adena = provider({
      DoContract: vi.fn().mockResolvedValue(success({
        hash: "b".repeat(64),
        height: "123",
        checkTx: { code: 0 },
        deliverTx: { code: 7, log: "insufficient funds" },
      })),
    });
    vi.stubGlobal("window", { adena });

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Withdraw",
      ),
    ).resolves.toEqual({
      status: "failed-on-chain",
      hash: "b".repeat(64),
      height: "123",
      message: "The transaction was included but failed on-chain: insufficient funds",
    });
  });

  it("keeps an Adena transaction-rejection response ambiguous", async () => {
    const adena = provider({
      DoContract: vi.fn().mockResolvedValue({
        status: "failure",
        code: 4000,
        type: "TRANSACTION_REJECTED",
        message: "User rejected the transaction.",
      }),
    });
    vi.stubGlobal("window", { adena });

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "CreateVault",
      ),
    ).resolves.toMatchObject({
      status: "rejected",
      message: expect.stringContaining("cannot rule out a broadcast"),
    });
  });

  it("recognizes Adena's typed rejection when the provider throws", async () => {
    const rejection = Object.assign(new Error("Approval rejected."), {
      type: "TRANSACTION_REJECTED",
      status: "failure",
    });
    const adena = provider({
      DoContract: vi.fn().mockRejectedValue(rejection),
    });
    vi.stubGlobal("window", { adena });

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Deposit",
      ),
    ).resolves.toMatchObject({
      status: "rejected",
      message: expect.stringContaining("cannot rule out a broadcast"),
    });
  });

  it("accepts supported nested hash-only responses as submitted, not confirmed", async () => {
    const hash = "c".repeat(64);
    const adena = provider({
      DoContract: vi.fn().mockResolvedValue(success({
        result: {
          tx_hash: hash,
          height: 124,
        },
      })),
    });
    vi.stubGlobal("window", { adena });

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Deposit",
      ),
    ).resolves.toEqual({ status: "submitted", hash, height: "124" });
  });

  it("extracts a hash from the supported direct sync-result shape", async () => {
    const hash = "d".repeat(64);
    const adena = provider({
      DoContract: vi.fn().mockResolvedValue({
        status: "success",
        code: 0,
        hash,
        data: "result-bytes",
        Log: "",
        error: null,
      }),
    });
    vi.stubGlobal("window", { adena });

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Withdraw",
      ),
    ).resolves.toEqual({ status: "submitted", hash });
  });

  it("extracts a hash nested in an unexpected Adena error after possible submission", async () => {
    const hash = "e".repeat(64);
    const adena = provider({
      DoContract: vi.fn().mockRejectedValue(Object.assign(
        new Error("Adena has encountered an unexpected error."),
        {
          data: {
            error: {
              response: {
                tx_response: { txHash: hash, height: "126" },
              },
            },
          },
        },
      )),
    });
    vi.stubGlobal("window", { adena });

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Deposit",
      ),
    ).resolves.toEqual({ status: "submitted", hash, height: "126" });
  });

  it("does not treat incomplete or thrown provider responses as failed", async () => {
    const incomplete = provider({
      DoContract: vi.fn().mockResolvedValue(success({ data: "accepted" })),
    });
    vi.stubGlobal("window", { adena: incomplete });
    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Deposit",
      ),
    ).resolves.toMatchObject({ status: "unverified" });

    const thrown = provider({
      DoContract: vi.fn().mockRejectedValue(new Error("provider disconnected")),
    });
    vi.stubGlobal("window", { adena: thrown });
    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Withdraw",
      ),
    ).resolves.toMatchObject({
      status: "unverified",
      message: expect.stringContaining("may have been submitted"),
    });
  });

  it("classifies explicit CheckTx rejection as a submission failure", async () => {
    const adena = provider({
      DoContract: vi.fn().mockResolvedValue(success({
        check_tx: { code: 4, log: "insufficient fee" },
      })),
    });
    vi.stubGlobal("window", { adena });

    await expect(
      sendRealmCall(
        { address, chainId: config.chainId },
        networkData,
        "Deposit",
      ),
    ).resolves.toMatchObject({
      status: "submission-failed",
      message: expect.stringContaining("insufficient fee"),
    });
  });

  it("removes app listeners when the subscription is cleaned up", () => {
    const callbacks: Partial<Record<"changedAccount" | "changedNetwork", (value: string) => void>> = {};
    const adena = provider({
      On: vi.fn((
        event: "changedAccount" | "changedNetwork",
        callback: (value: string) => void,
      ) => {
        callbacks[event] = callback;
        return true;
      }),
    });
    vi.stubGlobal("window", { adena });
    const listener = vi.fn();

    const unsubscribe = subscribeAdenaChanges(listener);
    callbacks.changedAccount?.(address);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(adena.On).toHaveBeenCalledTimes(2);

    unsubscribe();
    callbacks.changedNetwork?.(config.chainId);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
