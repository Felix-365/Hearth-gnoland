import { describe, expect, it, vi } from "vitest";
import { runWithInFlightGuard } from "./inFlight";

describe("synchronous transaction submission guard", () => {
  it("rejects a second submission until the first settles", async () => {
    const guard = { current: false };
    let finishFirst!: (value: string) => void;
    const firstAction = vi.fn(
      () => new Promise<string>((resolve) => {
        finishFirst = resolve;
      }),
    );
    const duplicateAction = vi.fn(async () => "duplicate");

    const first = runWithInFlightGuard(guard, firstAction);
    expect(guard.current).toBe(true);
    await expect(runWithInFlightGuard(guard, duplicateAction)).resolves.toBeUndefined();
    expect(duplicateAction).not.toHaveBeenCalled();

    finishFirst("broadcast result");
    await expect(first).resolves.toBe("broadcast result");
    expect(guard.current).toBe(false);
  });

  it("releases the guard after a rejected wallet request", async () => {
    const guard = { current: false };
    await expect(
      runWithInFlightGuard(guard, async () => {
        throw new Error("wallet rejected");
      }),
    ).rejects.toThrow("wallet rejected");
    expect(guard.current).toBe(false);
  });
});
