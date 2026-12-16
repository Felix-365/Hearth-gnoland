import { describe, expect, it } from "vitest";
import {
  clearPendingTransaction,
  clearPendingTransactionForOutcome,
  clearWalletSession,
  readPendingTransaction,
  readWalletSession,
  savePendingTransaction,
  saveWalletSession,
  touchWalletSession,
  type SessionStorageLike,
} from "./walletSession";

class MemoryStorage implements SessionStorageLike {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe("Adena wallet session storage", () => {
  it("restores only non-sensitive metadata while the session is active", () => {
    const storage = new MemoryStorage();
    expect(saveWalletSession(1_000, storage)).toBe(true);

    expect(readWalletSession(1_000 + 30 * 60 * 1000, storage)).toEqual({
      kind: "active",
      expiresAt: 1_000 + 45 * 60 * 1000,
    });
  });

  it("expires after the configured inactivity duration and refuses to renew an expired session", () => {
    const storage = new MemoryStorage();
    saveWalletSession(1_000, storage);
    const expiredAt = 1_000 + 45 * 60 * 1000;

    expect(readWalletSession(expiredAt, storage)).toEqual({ kind: "expired" });
    expect(touchWalletSession(expiredAt, storage)).toBe(false);
    expect(readWalletSession(expiredAt, storage)).toEqual({ kind: "missing" });
  });

  it("renews an active session on user activity and clears it on disconnect", () => {
    const storage = new MemoryStorage();
    saveWalletSession(1_000, storage);

    expect(touchWalletSession(20_000, storage)).toBe(true);
    expect(readWalletSession(20_000, storage).kind).toBe("active");
    expect(clearWalletSession(storage)).toBe(true);
    expect(readWalletSession(20_000, storage)).toEqual({ kind: "missing" });
  });

  it("persists an ambiguous transaction hold across an app refresh", () => {
    const storage = new MemoryStorage();
    const transaction = {
      id: "attempt-1",
      owner: "g1owner",
      func: "Deposit",
      recoveryLookup: false,
      startedAt: 1_000,
    };

    expect(savePendingTransaction(transaction, storage)).toBe(true);
    expect(readPendingTransaction(storage)).toEqual({
      kind: "pending",
      transaction,
    });
    expect(clearPendingTransaction(storage)).toBe(true);
    expect(readPendingTransaction(storage)).toEqual({ kind: "none" });
  });

  it.each(["confirmed", "failed-on-chain", "submission-failed"] as const)(
    "clears a transaction hold automatically after %s is conclusive",
    (outcome) => {
      const storage = new MemoryStorage();
      const transaction = {
        id: "attempt-final",
        owner: "g1owner",
        func: "Deposit",
        recoveryLookup: false,
        startedAt: 1_000,
      };
      savePendingTransaction(transaction, storage);

      expect(clearPendingTransactionForOutcome(transaction.id, outcome, storage)).toBe(true);
      expect(readPendingTransaction(storage)).toEqual({ kind: "none" });
    },
  );

  it.each(["pending", "unavailable", "rejected", "unverified"] as const)(
    "retains a transaction hold when outcome is %s",
    (outcome) => {
      const storage = new MemoryStorage();
      const transaction = {
        id: "attempt-unknown",
        owner: "g1owner",
        func: "Withdraw",
        recoveryLookup: false,
        startedAt: 1_000,
      };
      savePendingTransaction(transaction, storage);

      expect(clearPendingTransactionForOutcome(transaction.id, outcome, storage)).toBe(false);
      expect(readPendingTransaction(storage)).toMatchObject({
        kind: "pending",
        transaction,
      });
    },
  );
});
