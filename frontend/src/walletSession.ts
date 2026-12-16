import { config } from "./config";

export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PendingTransaction {
  id: string;
  owner: string;
  func: string;
  recoveryLookup: boolean;
  startedAt: number;
  hash?: string;
  height?: string;
}

export type WalletSessionRead =
  | { kind: "active"; expiresAt: number }
  | { kind: "missing" | "expired" | "invalid" | "unavailable" };

export type PendingTransactionRead =
  | { kind: "none" }
  | { kind: "pending"; transaction: PendingTransaction }
  | { kind: "invalid" | "unavailable" };
export type PendingTransactionOutcome =
  | "confirmed"
  | "failed-on-chain"
  | "submission-failed"
  | "manual-review"
  | "pending"
  | "unavailable"
  | "rejected"
  | "unverified";

const walletSessionKey = "hearth.wallet-session";
const pendingTransactionKey = "hearth.pending-transaction";

function resolveStorage(storage?: SessionStorageLike): SessionStorageLike | null {
  if (storage) return storage;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isPendingTransaction(value: unknown): value is PendingTransaction {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "owner" in value &&
    typeof value.owner === "string" &&
    "func" in value &&
    typeof value.func === "string" &&
    "recoveryLookup" in value &&
    typeof value.recoveryLookup === "boolean" &&
    "startedAt" in value &&
    typeof value.startedAt === "number" &&
    Number.isSafeInteger(value.startedAt) &&
    (!("hash" in value) || typeof value.hash === "string") &&
    (!("height" in value) || typeof value.height === "string")
  );
}

export function readWalletSession(
  now = Date.now(),
  storage?: SessionStorageLike,
  durationMs = config.walletSessionDurationMs,
): WalletSessionRead {
  const target = resolveStorage(storage);
  if (!target) return { kind: "unavailable" };
  try {
    const stored = target.getItem(walletSessionKey);
    if (stored === null) return { kind: "missing" };
    const value: unknown = JSON.parse(stored);
    if (
      typeof value !== "object" ||
      value === null ||
      !("lastActiveAt" in value) ||
      typeof value.lastActiveAt !== "number" ||
      !Number.isSafeInteger(value.lastActiveAt) ||
      value.lastActiveAt < 0
    ) {
      target.removeItem(walletSessionKey);
      return { kind: "invalid" };
    }
    const expiresAt = value.lastActiveAt + durationMs;
    if (expiresAt <= now) {
      target.removeItem(walletSessionKey);
      return { kind: "expired" };
    }
    return { kind: "active", expiresAt };
  } catch {
    return { kind: "unavailable" };
  }
}

export function saveWalletSession(
  now = Date.now(),
  storage?: SessionStorageLike,
): boolean {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    target.setItem(walletSessionKey, JSON.stringify({ lastActiveAt: now }));
    return true;
  } catch {
    return false;
  }
}

export function touchWalletSession(
  now = Date.now(),
  storage?: SessionStorageLike,
  durationMs = config.walletSessionDurationMs,
): boolean {
  if (readWalletSession(now, storage, durationMs).kind !== "active") return false;
  return saveWalletSession(now, storage);
}

export function clearWalletSession(storage?: SessionStorageLike): boolean {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    target.removeItem(walletSessionKey);
    return true;
  } catch {
    return false;
  }
}

export function readPendingTransaction(
  storage?: SessionStorageLike,
): PendingTransactionRead {
  const target = resolveStorage(storage);
  if (!target) return { kind: "unavailable" };
  try {
    const stored = target.getItem(pendingTransactionKey);
    if (stored === null) return { kind: "none" };
    const value: unknown = JSON.parse(stored);
    if (!isPendingTransaction(value)) return { kind: "invalid" };
    return { kind: "pending", transaction: value };
  } catch {
    return { kind: "unavailable" };
  }
}

export function savePendingTransaction(
  transaction: PendingTransaction,
  storage?: SessionStorageLike,
): boolean {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    target.setItem(pendingTransactionKey, JSON.stringify(transaction));
    return true;
  } catch {
    return false;
  }
}

export function clearPendingTransaction(storage?: SessionStorageLike): boolean {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    target.removeItem(pendingTransactionKey);
    return true;
  } catch {
    return false;
  }
}

export function clearPendingTransactionForOutcome(
  id: string,
  outcome: PendingTransactionOutcome,
  storage?: SessionStorageLike,
): boolean {
  if (
    outcome !== "confirmed" &&
    outcome !== "failed-on-chain" &&
    outcome !== "submission-failed" &&
    outcome !== "manual-review"
  ) {
    return false;
  }
  const stored = readPendingTransaction(storage);
  if (
    stored.kind === "unavailable" ||
    stored.kind === "invalid" ||
    (stored.kind === "pending" && stored.transaction.id !== id)
  ) {
    return false;
  }
  return clearPendingTransaction(storage);
}
