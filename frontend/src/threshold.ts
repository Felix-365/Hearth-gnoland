import type { VaultData } from "./gno";

export interface ThresholdFormState {
  owner: string | null;
  value: string;
  dirty: boolean;
}

export function synchronizeThreshold(
  state: ThresholdFormState,
  owner: string | null,
  vault: VaultData | null,
): ThresholdFormState {
  const matchesOwner = Boolean(owner && vault?.owner === owner);
  if (state.owner !== owner) {
    return {
      owner,
      value: matchesOwner && vault?.exists ? String(vault.threshold) : "",
      dirty: false,
    };
  }
  if (state.dirty || !matchesOwner || !vault) return state;
  return {
    owner,
    value: vault.exists ? String(vault.threshold) : "",
    dirty: false,
  };
}

export function parseThreshold(value: string, guardianCount: number): number {
  if (!/^\d+$/.test(value)) {
    throw new Error("Threshold must be a whole number.");
  }
  const threshold = Number(value);
  if (
    !Number.isSafeInteger(threshold) ||
    threshold < 0 ||
    threshold > guardianCount
  ) {
    throw new Error(`Threshold must be between 0 and ${guardianCount}.`);
  }
  return threshold;
}
