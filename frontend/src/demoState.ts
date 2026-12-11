export const demoGuardianIds = [
  "DEMO-GUARDIAN-ALPHA",
  "DEMO-GUARDIAN-BRAVO",
  "DEMO-GUARDIAN-CHARLIE",
] as const;

export const demoNewOwnerId = "DEMO-OWNER-002";
export const demoDepositMicroGnot = 1_250_000;
const allowedDemoGuardians: ReadonlySet<string> = new Set(demoGuardianIds);

export interface DemoRecovery {
  newOwner: string;
  approvals: string[];
  delayElapsed: boolean;
}

export interface DemoState {
  owner: string;
  vaultCreated: boolean;
  balanceMicroGnot: number;
  guardians: string[];
  threshold: number;
  recovery: DemoRecovery | null;
  completedRecovery: DemoRecovery | null;
  recoveryCompleted: boolean;
}

export type DemoAction =
  | { type: "RESET" }
  | { type: "CREATE_VAULT" }
  | { type: "DEPOSIT"; microGnot: number }
  | { type: "ADD_GUARDIAN"; guardian: string }
  | { type: "SET_THRESHOLD"; threshold: number }
  | { type: "INITIATE_RECOVERY"; guardian: string; newOwner: string }
  | { type: "APPROVE_RECOVERY"; guardian: string }
  | { type: "ELAPSE_DELAY" }
  | { type: "COMPLETE_RECOVERY" };

export function createInitialDemoState(): DemoState {
  return {
    owner: "DEMO-OWNER-001",
    vaultCreated: false,
    balanceMicroGnot: 0,
    guardians: [],
    threshold: 0,
    recovery: null,
    completedRecovery: null,
    recoveryCompleted: false,
  };
}

export function demoReducer(state: DemoState, action: DemoAction): DemoState {
  switch (action.type) {
    case "RESET":
      return createInitialDemoState();
    case "CREATE_VAULT":
      return state.vaultCreated ? state : { ...state, vaultCreated: true };
    case "DEPOSIT":
      if (
        !state.vaultCreated ||
        !Number.isSafeInteger(action.microGnot) ||
        action.microGnot <= 0 ||
        !Number.isSafeInteger(state.balanceMicroGnot + action.microGnot)
      ) {
        return state;
      }
      return {
        ...state,
        balanceMicroGnot: state.balanceMicroGnot + action.microGnot,
      };
    case "ADD_GUARDIAN":
      if (
        !state.vaultCreated ||
        state.recovery ||
        !allowedDemoGuardians.has(action.guardian) ||
        state.guardians.includes(action.guardian)
      ) {
        return state;
      }
      return { ...state, guardians: [...state.guardians, action.guardian] };
    case "SET_THRESHOLD":
      if (
        state.recovery ||
        !Number.isInteger(action.threshold) ||
        action.threshold < 1 ||
        action.threshold > state.guardians.length
      ) {
        return state;
      }
      return { ...state, threshold: action.threshold };
    case "INITIATE_RECOVERY":
      if (
        !state.vaultCreated ||
        state.recovery ||
        state.recoveryCompleted ||
        state.threshold < 1 ||
        state.threshold > state.guardians.length ||
        !state.guardians.includes(action.guardian) ||
        !action.newOwner.trim() ||
        action.newOwner === state.owner
      ) {
        return state;
      }
      return {
        ...state,
        recovery: {
          newOwner: action.newOwner,
          approvals: [action.guardian],
          delayElapsed: false,
        },
        recoveryCompleted: false,
      };
    case "APPROVE_RECOVERY":
      if (
        !state.recovery ||
        !state.guardians.includes(action.guardian) ||
        state.recovery.approvals.includes(action.guardian) ||
        state.recovery.approvals.length >= state.threshold
      ) {
        return state;
      }
      return {
        ...state,
        recovery: {
          ...state.recovery,
          approvals: [...state.recovery.approvals, action.guardian],
        },
      };
    case "ELAPSE_DELAY":
      if (!state.recovery || state.recovery.approvals.length < state.threshold) {
        return state;
      }
      return {
        ...state,
        recovery: { ...state.recovery, delayElapsed: true },
      };
    case "COMPLETE_RECOVERY":
      if (
        !state.recovery ||
        state.recovery.approvals.length < state.threshold ||
        !state.recovery.delayElapsed
      ) {
        return state;
      }
      return {
        ...state,
        owner: state.recovery.newOwner,
        recovery: null,
        completedRecovery: state.recovery,
        recoveryCompleted: true,
      };
  }
}
