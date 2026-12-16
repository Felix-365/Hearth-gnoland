import { useReducer, useState } from "react";
import { config } from "./config";
import {
  createInitialDemoState,
  demoDepositMicroGnot,
  demoGuardianIds,
  demoNewOwnerId,
  demoReducer,
} from "./demoState";

type DemoPage = "Dashboard" | "Vault" | "Guardians" | "Recovery" | "Settings";

const navigation: { name: DemoPage; icon: string }[] = [
  { name: "Dashboard", icon: "⌂" },
  { name: "Vault", icon: "◈" },
  { name: "Guardians", icon: "♧" },
  { name: "Recovery", icon: "⟳" },
  { name: "Settings", icon: "⚙" },
];

function formatGnot(microGnot: number): string {
  return (microGnot / 1_000_000).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  });
}

function BrandMark() {
  return (
    <div className="brand-mark" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

function DemoStat({
  label,
  value,
  detail,
  icon,
  accent = false,
}: {
  label: string;
  value: string;
  detail: string;
  icon: string;
  accent?: boolean;
}) {
  return (
    <article className={`stat-card${accent ? " stat-card-accent" : ""}`}>
      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <strong>{value}</strong>
      <p>{detail}</p>
    </article>
  );
}

export default function DemoApp() {
  const [page, setPage] = useState<DemoPage>("Dashboard");
  const [state, dispatch] = useReducer(
    demoReducer,
    undefined,
    createInitialDemoState,
  );
  const [notice, setNotice] = useState(
    "This walkthrough changes local sample state only. It never contacts a wallet or blockchain.",
  );
  const displayedRecovery = state.recovery ?? state.completedRecovery;
  const quorumReached = Boolean(
    displayedRecovery &&
      displayedRecovery.approvals.length >= state.threshold,
  );
  const canInitiate = Boolean(
    state.vaultCreated &&
      state.threshold > 0 &&
      state.threshold <= state.guardians.length &&
      !state.recovery &&
      !state.recoveryCompleted,
  );
  const nextApprover = state.guardians.find(
    (guardian) => !state.recovery?.approvals.includes(guardian),
  );
  const descriptions: Record<DemoPage, string> = {
    Dashboard: "A guided, local-only Hearth walkthrough.",
    Vault: "Create a sample vault and simulate a GNOT deposit.",
    Guardians: "Add sample guardians and set a recovery threshold.",
    Recovery: "Walk through guardian approval and the challenge delay.",
    Settings: "Production references, clearly separated from this demo.",
  };

  const createVault = () => {
    dispatch({ type: "CREATE_VAULT" });
    setNotice("SIMULATED: Sample vault created locally. Nothing was sent to Gno.land mainnet.");
  };

  const deposit = () => {
    dispatch({ type: "DEPOSIT", microGnot: demoDepositMicroGnot });
    setNotice("SIMULATED: 1.25 GNOT added to the sample balance only.");
  };

  const addGuardian = (guardian: string) => {
    dispatch({ type: "ADD_GUARDIAN", guardian });
    setNotice(`SIMULATED: ${guardian} added to this local sample vault.`);
  };

  return (
    <div className="app-shell demo-app">
      <aside className="sidebar">
        <a className="brand" href="?demo=1" onClick={(event) => event.preventDefault()}>
          <BrandMark />
          <span>HEARTH</span>
        </a>
        <div className="sidebar-label">DEMO WORKSPACE</div>
        <nav className="main-nav" aria-label="Demo navigation">
          {navigation.map((item) => (
            <button
              className={`nav-item${page === item.name ? " active" : ""}`}
              key={item.name}
              onClick={() => setPage(item.name)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.name}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="network-chip demo-network-chip">
            <span className="status-dot checking" />
            <div>
              <strong>DEMO · OFFLINE</strong>
              <small>No wallet or RPC</small>
            </div>
          </div>
          <p>All displayed identities and activity are sample data.</p>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="mobile-brand">
            <BrandMark />
            <span>HEARTH</span>
          </div>
          <div className="topbar-title">
            <h1>{page}</h1>
            <p>{descriptions[page]}</p>
          </div>
          <div className="topbar-actions">
            <span className="demo-mode-chip">DEMO · SIMULATED</span>
            <button
              className="button button-secondary"
              onClick={() => {
                dispatch({ type: "RESET" });
                setPage("Dashboard");
                setNotice("SIMULATED: Walkthrough reset to its deterministic starting state.");
              }}
            >
              Reset demo
            </button>
          </div>
        </header>

        <main className="content">
          <div className="notice notice-info demo-global-notice" role="status">
            <strong>DEMO MODE — SIMULATED DATA.</strong> Balances, addresses,
            approvals, delays, and actions below are deterministic local samples.
            No Adena, RPC request, transaction, or on-chain state is used.
          </div>
          <div className="notice notice-info demo-action-notice" aria-live="polite">
            {notice}
          </div>

          {page === "Dashboard" && (
            <Dashboard
              state={state}
              onNavigate={setPage}
              onCreateVault={createVault}
            />
          )}
          {page === "Vault" && (
            <Vault
              state={state}
              onCreateVault={createVault}
              onDeposit={deposit}
            />
          )}
          {page === "Guardians" && (
            <Guardians
              state={state}
              onAddGuardian={addGuardian}
              onSetThreshold={() => {
                dispatch({ type: "SET_THRESHOLD", threshold: 2 });
                setNotice("SIMULATED: Recovery threshold set to 2 of 2 guardians.");
              }}
            />
          )}
          {page === "Recovery" && (
            <Recovery
              state={state}
              canInitiate={canInitiate}
              quorumReached={quorumReached}
              nextApprover={nextApprover}
              onInitiate={() => {
                dispatch({
                  type: "INITIATE_RECOVERY",
                  guardian: demoGuardianIds[0],
                  newOwner: demoNewOwnerId,
                });
                setNotice(
                  "SIMULATED: Guardian Alpha initiated recovery and counts as the first approval.",
                );
              }}
              onApprove={() => {
                if (!nextApprover) return;
                dispatch({ type: "APPROVE_RECOVERY", guardian: nextApprover });
                setNotice(`SIMULATED: ${nextApprover} approved the sample request.`);
              }}
              onElapseDelay={() => {
                dispatch({ type: "ELAPSE_DELAY" });
                setNotice(
                  "SIMULATED: The demo advanced past the 100-block challenge delay. No chain blocks elapsed.",
                );
              }}
              onComplete={() => {
                dispatch({ type: "COMPLETE_RECOVERY" });
                setNotice(
                  "SIMULATED: Sample ownership changed locally. No recovery was broadcast or executed on-chain.",
                );
              }}
            />
          )}
          {page === "Settings" && <Settings />}

          <footer className="page-footer">
            <span>Hearth · simulation-only walkthrough</span>
            <a href="/">Return to live application</a>
          </footer>
        </main>
      </div>
    </div>
  );
}

function Dashboard({
  state,
  onNavigate,
  onCreateVault,
}: {
  state: ReturnType<typeof createInitialDemoState>;
  onNavigate: (page: DemoPage) => void;
  onCreateVault: () => void;
}) {
  const steps = [
    ["Create a vault", state.vaultCreated],
    ["Deposit sample GNOT", state.balanceMicroGnot > 0],
    ["Add guardians and threshold", state.guardians.length >= state.threshold && state.threshold > 0],
    [
      "Reach guardian quorum",
      Boolean(state.recovery && state.recovery.approvals.length >= state.threshold) ||
        state.recoveryCompleted,
    ],
    ["Pass delay and complete recovery", state.recoveryCompleted],
  ] as const;

  return (
    <>
      <section className="welcome-row">
        <div>
          <div className="eyebrow">YOUR HEARTH · SIMULATED WALKTHROUGH</div>
          <h2>Security you can share.</h2>
          <p>
            Explore the vault and guardian recovery journey using deterministic
            sample data.
          </p>
        </div>
        <div className="welcome-mark"><BrandMark /></div>
      </section>

      <section className="stat-grid">
        <DemoStat
          label="Vault balance · simulated"
          value={`${formatGnot(state.balanceMicroGnot)} GNOT`}
          detail={state.vaultCreated ? "Local sample balance" : "Create the sample vault first"}
          icon="◈"
          accent
        />
        <DemoStat
          label="Guardians · simulated"
          value={String(state.guardians.length)}
          detail={`${state.threshold} approvals required · sample`}
          icon="♧"
        />
        <DemoStat
          label="Vault status · simulated"
          value={state.recoveryCompleted ? "Recovered" : state.vaultCreated ? "Protected" : "Not created"}
          detail={state.owner}
          icon="✓"
        />
      </section>

      <section className="section-grid demo-dashboard-grid">
        <article className="panel demo-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">WALKTHROUGH</div>
              <h3>Complete the sample journey</h3>
            </div>
            <span className="demo-simulated-tag">SIMULATED</span>
          </div>
          <ol className="demo-step-list">
            {steps.map(([label, complete], index) => (
              <li key={label}>
                <span className={complete ? "demo-step-number complete" : "demo-step-number"}>
                  {complete ? "✓" : index + 1}
                </span>
                <span>{label}</span>
                <small>{complete ? "Done · simulated" : "Next · simulated"}</small>
              </li>
            ))}
          </ol>
          <div className="demo-button-row">
            <button
              className="button button-primary"
              onClick={state.vaultCreated ? () => onNavigate("Vault") : onCreateVault}
            >
              {state.vaultCreated ? "Continue to vault" : "Create sample vault"}
            </button>
            <button className="button button-secondary" onClick={() => onNavigate("Recovery")}>
              Recovery walkthrough
            </button>
          </div>
        </article>

        <article className="panel demo-panel">
          <div className="eyebrow">SECURITY MODEL</div>
          <h3>Collective recovery, owner-controlled assets</h3>
          <p className="panel-copy">
            Guardians propose and approve a new owner. The configured threshold
            and challenge delay protect against an immediate ownership change.
            The deployed realm enforces these rules; this page only illustrates
            the sequence.
          </p>
          <div className="demo-sample-note">
            Sample identities such as <code>DEMO-OWNER-001</code> are labels,
            not Gno addresses.
          </div>
        </article>
      </section>
    </>
  );
}

function Vault({
  state,
  onCreateVault,
  onDeposit,
}: {
  state: ReturnType<typeof createInitialDemoState>;
  onCreateVault: () => void;
  onDeposit: () => void;
}) {
  return (
    <>
      <section className="balance-banner">
        <div>
          <div className="eyebrow">SIMULATED VAULT BALANCE</div>
          <strong>{formatGnot(state.balanceMicroGnot)} <small>GNOT</small></strong>
          <p>Local-only sample value. This is not a wallet or on-chain balance.</p>
        </div>
        <span className="balance-mark">◈</span>
      </section>
      <section className="section-grid demo-dashboard-grid">
        <article className="panel demo-panel">
          <div className="panel-heading">
            <div><div className="eyebrow">VAULT · SIMULATED</div><h3>{state.vaultCreated ? "Sample vault created" : "Create a sample vault"}</h3></div>
            <span className="demo-simulated-tag">NO TRANSACTION</span>
          </div>
          <div className="demo-detail-row"><span>Sample owner</span><strong>{state.owner}</strong></div>
          {!state.vaultCreated ? (
            <button className="button button-primary full-width" onClick={onCreateVault}>
              Simulate vault creation
            </button>
          ) : (
            <button className="button button-primary full-width" onClick={onDeposit}>
              Simulate deposit +1.25 GNOT
            </button>
          )}
          <p className="footnote">
            {state.vaultCreated
              ? "The deposit changes only the deterministic demo balance."
              : "Creating this sample vault changes only local demo state."}
          </p>
        </article>
        <article className="panel demo-panel">
          <div className="eyebrow">DEMO SAFETY</div>
          <h3>Nothing is sent to the chain</h3>
          <p className="panel-copy">
            Demo mode does not mount the live app, call the RPC, inspect a wallet,
            sign a message, or submit a transaction. Reload or use Reset demo to
            return to the same starting state.
          </p>
        </article>
      </section>
    </>
  );
}

function Guardians({
  state,
  onAddGuardian,
  onSetThreshold,
}: {
  state: ReturnType<typeof createInitialDemoState>;
  onAddGuardian: (guardian: string) => void;
  onSetThreshold: () => void;
}) {
  const guardiansReady = demoGuardianIds.slice(0, 2).every((guardian) =>
    state.guardians.includes(guardian),
  );

  return (
    <>
      <section className="section-intro">
        <div className="eyebrow">GUARDIAN MANAGEMENT · SIMULATED</div>
        <h2>Choose who can help recover access.</h2>
        <p>These deterministic sample identities are not real Gno addresses.</p>
      </section>
      <section className="section-grid demo-dashboard-grid">
        <article className="panel demo-panel">
          <div className="panel-heading">
            <div><div className="eyebrow">SAMPLE GUARDIANS</div><h3>{state.guardians.length} registered · simulated</h3></div>
            <span className="demo-simulated-tag">LOCAL ONLY</span>
          </div>
          {state.guardians.length ? (
            <div className="guardian-list">
              {state.guardians.map((guardian, index) => (
                <div className="guardian-row" key={guardian}>
                  <span className="guardian-avatar">{String(index + 1).padStart(2, "0")}</span>
                  <span className="guardian-address">{guardian}</span>
                  <span className="demo-simulated-tag">DEMO</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-list">No sample guardians added yet.</div>
          )}
          <div className="demo-button-row">
            {demoGuardianIds.slice(0, 2).map((guardian) => (
              <button
                className="button button-secondary"
                key={guardian}
                disabled={
                  !state.vaultCreated ||
                  Boolean(state.recovery) ||
                  state.guardians.includes(guardian)
                }
                onClick={() => onAddGuardian(guardian)}
              >
                Add {guardian.replace("DEMO-GUARDIAN-", "")}
              </button>
            ))}
          </div>
        </article>
        <article className="panel demo-panel">
          <div className="eyebrow">APPROVAL RULE · SIMULATED</div>
          <h3>{state.threshold} of {state.guardians.length} threshold</h3>
          <p className="panel-copy">
            The sample recovery requires two distinct registered guardians.
            Threshold changes here affect only local demo state.
          </p>
          <button
            className="button button-primary full-width"
            disabled={!guardiansReady || state.threshold === 2 || Boolean(state.recovery)}
            onClick={onSetThreshold}
          >
            Set threshold to 2 of 2
          </button>
          {!state.vaultCreated && (
            <p className="footnote">Create the sample vault before adding guardians.</p>
          )}
        </article>
      </section>
    </>
  );
}

function Recovery({
  state,
  canInitiate,
  quorumReached,
  nextApprover,
  onInitiate,
  onApprove,
  onElapseDelay,
  onComplete,
}: {
  state: ReturnType<typeof createInitialDemoState>;
  canInitiate: boolean;
  quorumReached: boolean;
  nextApprover: string | undefined;
  onInitiate: () => void;
  onApprove: () => void;
  onElapseDelay: () => void;
  onComplete: () => void;
}) {
  const recovery = state.recovery ?? state.completedRecovery;

  return (
    <>
      <section className="section-intro">
        <div className="eyebrow">GUARDIAN-LED RECOVERY · SIMULATED</div>
        <h2>Review and complete a sample recovery.</h2>
        <p>No real approvals, block delays, or ownership changes occur here.</p>
      </section>
      <section className="section-grid recovery-grid">
        <article className="panel recovery-status-panel demo-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">CURRENT SAMPLE STATUS</div>
              <h3>
                {state.recoveryCompleted
                  ? "Recovery complete · simulated"
                  : recovery
                    ? "Recovery proposal · simulated"
                    : "No active sample proposal"}
              </h3>
            </div>
            <span className={`status-badge ${quorumReached ? "calm" : "warning"}`}>
              {quorumReached ? "Quorum reached · demo" : "Sample state"}
            </span>
          </div>
          <div className="recovery-facts">
            <div><span>Sample owner</span><strong>{state.owner}</strong></div>
            <div><span>Approvals</span><strong>{recovery ? `${recovery.approvals.length} / ${state.threshold}` : "—"}</strong></div>
            <div><span>Challenge delay</span><strong>{recovery?.delayElapsed ? "Elapsed · simulated" : "100 blocks · simulated"}</strong></div>
          </div>
          {recovery && (
            <>
              <div className="recovery-destination">
                <span>Proposed new owner · sample identifier</span>
                <strong>{recovery.newOwner}</strong>
              </div>
              <div className="approval-meter">
                <div className="meter-label">
                  <span>Guardian approvals · simulated</span>
                  <strong>{recovery.approvals.length} / {state.threshold}</strong>
                </div>
                <div className="meter-track">
                  <span
                    style={{
                      width: `${Math.min(100, (recovery.approvals.length / state.threshold) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            </>
          )}
          <div className="demo-check-list">
            <div><span>Registered guardian initiates</span><strong>{recovery ? "PASS · simulated" : "Waiting"}</strong></div>
            <div><span>Approval threshold reached</span><strong>{quorumReached ? "PASS · simulated" : "Waiting"}</strong></div>
            <div><span>100-block challenge delay</span><strong>{recovery?.delayElapsed ? "PASS · simulated" : "Not elapsed · simulated"}</strong></div>
            <div><span>Completion changes local sample owner</span><strong>{state.recoveryCompleted ? "Done · simulated" : "Locked until checks pass"}</strong></div>
          </div>
          <p className="footnote">
            “Elapsed” is a button-driven demo state, not measured chain time.
          </p>
        </article>

        <article className="panel recovery-actions demo-panel">
          <div className="eyebrow">RECOVERY ACTIONS</div>
          <h3>Walk through the guarded steps</h3>
          {!state.recoveryCompleted && !recovery && (
            <>
              <p className="panel-copy">
                A registered sample guardian initiates and counts as the first approval.
              </p>
              <button className="button button-primary full-width" disabled={!canInitiate} onClick={onInitiate}>
                Simulate guardian initiation
              </button>
              {!canInitiate && (
                <p className="footnote">
                  Create the vault, add two sample guardians, and set threshold 2 of 2 first.
                </p>
              )}
            </>
          )}
          {!state.recoveryCompleted && recovery && !quorumReached && (
            <>
              <p className="panel-copy">
                The initiating guardian is approval one. A second registered guardian must approve.
              </p>
              <button className="button button-primary full-width" disabled={!nextApprover} onClick={onApprove}>
                Simulate {nextApprover ?? "guardian"} approval
              </button>
            </>
          )}
          {!state.recoveryCompleted && recovery && quorumReached && !recovery.delayElapsed && (
            <>
              <p className="panel-copy">
                Quorum is satisfied. Completion remains locked until the challenge delay passes.
              </p>
              <button className="button button-secondary full-width" onClick={onElapseDelay}>
                Simulate 100-block delay elapsed
              </button>
              <button className="button button-primary full-width" disabled>
                Complete recovery · locked
              </button>
            </>
          )}
          {!state.recoveryCompleted && recovery?.delayElapsed && (
            <button className="button button-success full-width" onClick={onComplete}>
              Complete recovery · simulated
            </button>
          )}
          {state.recoveryCompleted && (
            <div className="notice notice-success demo-complete-notice">
              SIMULATED COMPLETION: sample owner is now {state.owner}. No on-chain action occurred.
            </div>
          )}
          <p className="footnote">Every button changes local demo state only.</p>
        </article>
      </section>
    </>
  );
}

function Settings() {
  return (
    <>
      <section className="section-intro">
        <div className="eyebrow">TECHNICAL REFERENCE</div>
        <h2>Production architecture</h2>
        <p>These deployment references describe the real project, not demo-mode queries.</p>
      </section>
      <section className="section-grid demo-dashboard-grid">
        <article className="panel demo-panel">
          <div className="eyebrow">MAINNET TARGET · REFERENCE</div>
          <h3>Gno.land mainnet · {config.chainId}</h3>
          <div className="demo-detail-row"><span>Chain ID</span><strong>{config.chainId}</strong></div>
          <div className="demo-detail-row"><span>Realm path</span><strong>{config.realmPath}</strong></div>
          <div className="demo-detail-row"><span>RPC endpoint</span><strong>{config.rpcUrl}</strong></div>
          <p className="footnote">
            Demo mode does not contact this RPC. Simulated state is never merged with RPC data.
          </p>
        </article>
        <article className="panel demo-panel">
          <div className="eyebrow">STACK</div>
          <h3>Gno smart contracts · React · TypeScript · Vite</h3>
          <p className="panel-copy">
            The deployed realm enforces owner permissions, guardian membership,
            threshold approvals, challenge delays, request expiry, and recovery
            cooldown rules. This demo demonstrates the journey; only the realm
            enforces those rules on-chain.
          </p>
          <div className="notice notice-info">
            This isolated demo never connects to Adena or submits transactions.
            Return to the live app to use the wallet and Gno.land mainnet RPC.
          </div>
        </article>
      </section>
    </>
  );
}
