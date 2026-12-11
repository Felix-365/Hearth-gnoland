import { describe, expect, it } from "vitest";
import type { VaultData } from "./gno";
import { parseThreshold, synchronizeThreshold } from "./threshold";

function vault(owner: string, threshold: number, exists = true): VaultData {
  return {
    owner,
    exists,
    balance: 0,
    threshold,
    guardians: ["g1guardian"],
    recovery: null,
  };
}

describe("recovery threshold form", () => {
  it("initializes and refreshes a clean form from the selected vault", () => {
    const initial = { owner: null, value: "", dirty: false };
    expect(synchronizeThreshold(initial, "g1owner", vault("g1owner", 2))).toEqual({
      owner: "g1owner",
      value: "2",
      dirty: false,
    });

    expect(
      synchronizeThreshold(
        { owner: "g1owner", value: "2", dirty: false },
        "g1owner",
        vault("g1owner", 3),
      ).value,
    ).toBe("3");
  });

  it("preserves unsaved input for the same owner but resets on account change", () => {
    const edited = { owner: "g1owner", value: "1", dirty: true };
    expect(synchronizeThreshold(edited, "g1owner", vault("g1owner", 2))).toBe(edited);
    expect(
      synchronizeThreshold(edited, "g1other", vault("g1other", 2)),
    ).toEqual({ owner: "g1other", value: "2", dirty: false });
  });

  it("validates the range against the current guardian count", () => {
    expect(parseThreshold("0", 0)).toBe(0);
    expect(parseThreshold("2", 3)).toBe(2);
    expect(() => parseThreshold("-1", 3)).toThrow();
    expect(() => parseThreshold("1.5", 3)).toThrow();
    expect(() => parseThreshold("4", 3)).toThrow();
  });
});
