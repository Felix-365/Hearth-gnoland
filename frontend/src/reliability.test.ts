import { describe, expect, it, vi } from "vitest";
import {
  canApproveRecovery,
  canInitiateRecovery,
  clearAfterSuccess,
  isRegisteredGuardian,
  LatestRequestTracker,
} from "./reliability";
import type { VaultData } from "./gno";

const guardian = "g1guardian";
const nonGuardian = "g1other";

function recovery(
  overrides: Partial<NonNullable<VaultData["recovery"]>> = {},
): NonNullable<VaultData["recovery"]> {
  return {
    pending: true,
    requestId: 1,
    approvalCount: 1,
    newOwner: "g1newowner",
    canComplete: false,
    withdrawalsLocked: false,
    expired: false,
    cooldown: false,
    ...overrides,
  };
}

describe("frontend reliability guards", () => {
  it("does not offer guardian approval to a non-guardian", () => {
    expect(canApproveRecovery(recovery(), [guardian], nonGuardian)).toBe(false);
    expect(canApproveRecovery(recovery(), [guardian], guardian)).toBe(true);
  });

  it("disables recovery initiation during cooldown", () => {
    const vault = {
      guardians: [guardian],
      threshold: 1,
      recovery: recovery({ pending: false, cooldown: true }),
    };

    expect(canInitiateRecovery(vault, guardian)).toBe(false);
    expect(
      canInitiateRecovery(
        { ...vault, recovery: recovery({ pending: false }) },
        guardian,
      ),
    ).toBe(true);
  });

  it("allows only registered guardians to initiate a configured recovery", () => {
    const vault = {
      guardians: [guardian],
      threshold: 1,
      recovery: recovery({ pending: false }),
    };
    expect(canInitiateRecovery(vault, nonGuardian)).toBe(false);
    expect(isRegisteredGuardian(vault.guardians, guardian)).toBe(true);
  });

  it("prevents an older vault read from becoming current after a newer account read", () => {
    const requests = new LatestRequestTracker();
    const oldRequest = requests.begin("primary");
    const newRequest = requests.begin("primary");

    expect(requests.isCurrent("primary", oldRequest)).toBe(false);
    expect(requests.isCurrent("primary", newRequest)).toBe(true);
  });

  it("does not let an older RPC response overwrite the newer account result", async () => {
    const requests = new LatestRequestTracker();
    let displayedOwner = "";
    const oldRequest = requests.begin("primary");
    const oldResponse = Promise.resolve("old account").then((owner) => {
      if (requests.isCurrent("primary", oldRequest)) displayedOwner = owner;
    });
    const newRequest = requests.begin("primary");
    const newResponse = Promise.resolve("new account").then((owner) => {
      if (requests.isCurrent("primary", newRequest)) displayedOwner = owner;
    });

    await Promise.all([oldResponse, newResponse]);
    expect(displayedOwner).toBe("new account");
  });

  it("invalidates pending reads when the component unmounts or account changes", () => {
    const requests = new LatestRequestTracker();
    const request = requests.begin("primary");
    requests.invalidate("primary");
    expect(requests.isCurrent("primary", request)).toBe(false);
  });

  it.each(["deposit", "withdrawal", "guardian addition"])(
    "preserves %s form values after a failed transaction",
    async (field) => {
      let value = `entered ${field}`;
      const clear = vi.fn(() => {
        value = "";
      });
      await expect(clearAfterSuccess(Promise.resolve(false), clear)).resolves.toBe(false);
      expect(clear).not.toHaveBeenCalled();
      expect(value).toBe(`entered ${field}`);
    },
  );

  it.each(["deposit", "withdrawal", "guardian addition"])(
    "clears %s form values only after transaction success",
    async (field) => {
      let value = `entered ${field}`;
      const clear = vi.fn(() => {
        value = "";
      });
      await expect(clearAfterSuccess(Promise.resolve(true), clear)).resolves.toBe(true);
      expect(clear).toHaveBeenCalledOnce();
      expect(value).toBe("");
    },
  );

  it("preserves form values when a transaction request rejects", async () => {
    const clear = vi.fn();
    await expect(
      clearAfterSuccess(Promise.reject(new Error("wallet rejected")), clear),
    ).rejects.toThrow("wallet rejected");
    expect(clear).not.toHaveBeenCalled();
  });
});
