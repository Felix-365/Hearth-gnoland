import type { VaultData } from "./gno";

type RecoveryEligibility = Pick<VaultData, "guardians" | "threshold" | "recovery">;

export class LatestRequestTracker {
  private readonly versions = new Map<string, number>();

  begin(key: string): number {
    const version = (this.versions.get(key) ?? 0) + 1;
    this.versions.set(key, version);
    return version;
  }

  invalidate(key: string): void {
    this.begin(key);
  }

  isCurrent(key: string, version: number): boolean {
    return this.versions.get(key) === version;
  }
}

export function isRegisteredGuardian(
  guardians: string[],
  accountAddress: string | null,
): boolean {
  return accountAddress !== null && guardians.includes(accountAddress);
}

export function canInitiateRecovery(
  vault: RecoveryEligibility,
  accountAddress: string | null,
): boolean {
  return (
    isRegisteredGuardian(vault.guardians, accountAddress) &&
    vault.threshold >= 1 &&
    vault.threshold <= vault.guardians.length &&
    !vault.recovery?.pending &&
    !vault.recovery?.cooldown
  );
}

export function canApproveRecovery(
  recovery: VaultData["recovery"],
  guardians: string[],
  accountAddress: string | null,
): boolean {
  return (
    recovery !== null &&
    recovery.pending &&
    !recovery.expired &&
    isRegisteredGuardian(guardians, accountAddress)
  );
}

export async function clearAfterSuccess(
  request: Promise<boolean>,
  clear: () => void,
): Promise<boolean> {
  const succeeded = await request;
  if (succeeded) clear();
  return succeeded;
}
