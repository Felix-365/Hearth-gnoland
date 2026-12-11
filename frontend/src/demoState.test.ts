import { describe, expect, it } from "vitest";
import {
  createInitialDemoState,
  demoDepositMicroGnot,
  demoGuardianIds,
  demoNewOwnerId,
  demoReducer,
} from "./demoState";

describe("isolated Hearth demo state", () => {
  it("starts with deterministic sample data and no created vault", () => {
    expect(createInitialDemoState()).toEqual({
      owner: "DEMO-OWNER-001",
      vaultCreated: false,
      balanceMicroGnot: 0,
      guardians: [],
      threshold: 0,
      recovery: null,
      completedRecovery: null,
      recoveryCompleted: false,
    });
  });

  it("does not allow deposits before vault creation and applies a simulated deposit", () => {
    const initial = createInitialDemoState();
    expect(
      demoReducer(initial, {
        type: "DEPOSIT",
        microGnot: demoDepositMicroGnot,
      }),
    ).toBe(initial);

    const created = demoReducer(initial, { type: "CREATE_VAULT" });
    const deposited = demoReducer(created, {
      type: "DEPOSIT",
      microGnot: demoDepositMicroGnot,
    });
    expect(deposited.balanceMicroGnot).toBe(demoDepositMicroGnot);
  });

  it("requires registered demo guardians before setting a threshold", () => {
    const created = demoReducer(createInitialDemoState(), {
      type: "CREATE_VAULT",
    });
    const invalid = demoReducer(created, {
      type: "SET_THRESHOLD",
      threshold: 2,
    });
    expect(invalid).toBe(created);

    const withGuardians = demoGuardianIds.slice(0, 2).reduce(
      (state, guardian) =>
        demoReducer(state, { type: "ADD_GUARDIAN", guardian }),
      created,
    );
    expect(
      demoReducer(withGuardians, { type: "SET_THRESHOLD", threshold: 2 })
        .threshold,
    ).toBe(2);
  });

  it("counts the initiating guardian and rejects unregistered approvals", () => {
    const guardianA = demoGuardianIds[0];
    const guardianB = demoGuardianIds[1];
    const prepared = demoGuardianIds.slice(0, 2).reduce(
      (state, guardian) =>
        demoReducer(state, { type: "ADD_GUARDIAN", guardian }),
      demoReducer(createInitialDemoState(), { type: "CREATE_VAULT" }),
    );
    const configured = demoReducer(prepared, {
      type: "SET_THRESHOLD",
      threshold: 2,
    });
    const pending = demoReducer(configured, {
      type: "INITIATE_RECOVERY",
      guardian: guardianA,
      newOwner: demoNewOwnerId,
    });

    expect(pending.recovery?.approvals).toEqual([guardianA]);
    expect(
      demoReducer(pending, {
        type: "APPROVE_RECOVERY",
        guardian: "NOT-A-REGISTERED-GUARDIAN",
      }),
    ).toBe(pending);
    expect(
      demoReducer(pending, { type: "APPROVE_RECOVERY", guardian: guardianB })
        .recovery?.approvals,
    ).toEqual([guardianA, guardianB]);
  });

  it("locks guardian and threshold edits after recovery begins", () => {
    const prepared = demoGuardianIds.slice(0, 2).reduce(
      (state, guardian) =>
        demoReducer(state, { type: "ADD_GUARDIAN", guardian }),
      demoReducer(createInitialDemoState(), { type: "CREATE_VAULT" }),
    );
    const configured = demoReducer(prepared, {
      type: "SET_THRESHOLD",
      threshold: 2,
    });
    const pending = demoReducer(configured, {
      type: "INITIATE_RECOVERY",
      guardian: demoGuardianIds[0],
      newOwner: demoNewOwnerId,
    });

    expect(
      demoReducer(pending, {
        type: "ADD_GUARDIAN",
        guardian: demoGuardianIds[2],
      }),
    ).toBe(pending);
    expect(
      demoReducer(pending, { type: "SET_THRESHOLD", threshold: 1 }),
    ).toBe(pending);
  });

  it("blocks simulated completion until quorum and the delay are satisfied", () => {
    const guardianA = demoGuardianIds[0];
    const guardianB = demoGuardianIds[1];
    const initial = createInitialDemoState();
    const prepared = demoGuardianIds.slice(0, 2).reduce(
      (state, guardian) =>
        demoReducer(state, { type: "ADD_GUARDIAN", guardian }),
      demoReducer(initial, { type: "CREATE_VAULT" }),
    );
    const configured = demoReducer(prepared, {
      type: "SET_THRESHOLD",
      threshold: 2,
    });
    const pending = demoReducer(configured, {
      type: "INITIATE_RECOVERY",
      guardian: guardianA,
      newOwner: demoNewOwnerId,
    });
    expect(
      demoReducer(pending, { type: "COMPLETE_RECOVERY" }),
    ).toBe(pending);

    const quorum = demoReducer(pending, {
      type: "APPROVE_RECOVERY",
      guardian: guardianB,
    });
    expect(
      demoReducer(quorum, { type: "ELAPSE_DELAY" }).recovery?.delayElapsed,
    ).toBe(true);

    const elapsed = demoReducer(quorum, { type: "ELAPSE_DELAY" });
    const completed = demoReducer(elapsed, { type: "COMPLETE_RECOVERY" });
    expect(completed.owner).toBe(demoNewOwnerId);
    expect(completed.recovery).toBeNull();
    expect(completed.completedRecovery).toEqual({
      newOwner: demoNewOwnerId,
      approvals: [guardianA, guardianB],
      delayElapsed: true,
    });
    expect(completed.recoveryCompleted).toBe(true);
    expect(quorum.owner).toBe("DEMO-OWNER-001");
  });
});
