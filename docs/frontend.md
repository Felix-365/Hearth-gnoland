# Hearth Frontend

## Run

The project is stored in Ubuntu WSL. Run frontend commands with native WSL
Node so tools resolve the WSL working directory correctly. On this machine,
the npm CLI is supplied by Windows Node; from PowerShell invoke it through WSL
Node:

```powershell
wsl.exe -d Ubuntu -- bash -lc 'cd /mnt/c/Users/USER/Desktop/Hackathon/Hearth/hearth/frontend && /usr/bin/node /mnt/c/Program\ Files/nodejs/node_modules/npm/bin/npm-cli.js run dev'
```

Use `install`, `test`, or `run build` in place of `run dev` for those npm
commands. Then open `http://localhost:5173`. The development server polls for
file changes because the Windows file watcher does not reliably watch files on
the WSL network share.

## Local simulated walkthrough

Open the Vite URL with `?demo=1` (for example,
`http://localhost:5174/?demo=1`) to use the isolated walkthrough. It is
prominently labelled **DEMO MODE — SIMULATED DATA**. Vault creation, the
1.25 GNOT sample deposit, guardian setup, approvals, delay, and recovery
completion change deterministic in-memory state only. The route does not mount
the live app, contact Adena or Onyx, or submit transactions. Use `/` for the
normal frontend and its genuine read-only RPC integration.

## Network configuration

`src/config.ts` is the single source for the Onyx RPC endpoint, chain ID,
realm package path, and native denomination. `index.html` publishes the
`gnoconnect:rpc` and `gnoconnect:chainid` metadata. The realm package path is
`gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth`.

The frontend checks the RPC's `status` response and chain ID, then probes the
package with `vm/qpkg_json`. If the package cannot be queried, it shows an
unavailable state and disables transactions instead of supplying demo data.
On December 11, 2026, the configured RPC reported chain `onyx-1` at height
1,778,458, and `vm/qpkg_json` confirmed the configured Hearth package exists.
Read-only `qeval_json` queries confirmed the configured owner's vault exists,
has 50,000 ugnot (0.05 GNOT), and has threshold 2. No transaction was sent as
part of that verification.

Without a connected wallet, open **Recovery**, enter the vault owner's address,
and choose **Load vault**. This performs live RPC queries and displays the
vault's recovery state; the page does not submit actions unless Adena is
connected and the realm/RPC checks pass.

## Realm interface used

The following signatures are exported by `realm/hearth.gno`:

| Function | Caller / behavior |
| --- | --- |
| `CreateVault(cur realm)` | Authenticated caller creates their only vault. |
| `AddGuardian(cur realm, guardian address)` | Current owner only. |
| `RemoveGuardian(cur realm, guardian address)` | Current owner only. |
| `SetThreshold(cur realm, threshold int)` | Current owner only. |
| `Deposit(cur realm)` | Current owner; direct call must attach positive UGNOT only. |
| `Withdraw(cur realm, to address, amount int64)` | Current owner; sends actual UGNOT and is blocked during an approved recovery. |
| `InitiateRecovery(cur realm, owner address, newOwner address) int64` | Registered guardian; starts a destination-bound proposal and counts as the first approval. |
| `ApproveRecovery(cur realm, owner address, requestID int64, newOwner address)` | Registered guardian; one approval per request, matching its ID and destination. |
| `CancelRecovery(cur realm)` | Current owner cancels an unexpired pending request. |
| `CompleteRecovery(cur realm, owner address)` | Permissionless after the configured threshold and delay are satisfied. |
| `VaultExists(owner address) bool` | Read. |
| `VaultOwner(owner address) address` | Read. |
| `Guardians(owner address) []address` | Read. |
| `RecoveryThreshold(owner address) int` | Read. |
| `VaultBalance(owner address) int64` | Read; realm's accounted UGNOT balance. |
| `RecoveryStatus(owner address) (pending bool, requestID int64, approvalCount int, newOwner address, canComplete bool, withdrawalsLocked bool, expired bool, cooldown bool)` | Read; exposes flags rather than exact remaining block counts. |

## Integration details and limits

- Adena is detected through `window.adena`. The app requests an account with
  `AddEstablish("Hearth", ["onyx-1"])`, accepts Adena's documented
  `ALREADY_CONNECTED` response, then validates the response envelope and reads
  account/network fields from `GetAccount().data` and `GetNetwork().data`.
  Connection requests share one in-flight attempt and time out after 30
  seconds; late responses are ignored. A rejected approval has a distinct
  diagnostic, and provider error details are reduced to safe text.
  The selected wallet chain is reported separately from RPC status; a chain
  mismatch blocks contract actions and is never corrected by an automatic
  network switch. Realm availability is checked independently of wallet state,
  so an undeployed package does not invalidate a confirmed wallet connection.
  It subscribes to Adena's `changedAccount` and `changedNetwork` events, with
  focus/visibility refresh as a fallback. Adena documents `On` but no
  unsubscribe method; the app keeps one provider hook and removes its local
  listener during effect cleanup. Disconnect clears only the page's local
  wallet state; it does not claim to disconnect Adena itself.
- Transactions use Adena `DoContract` with a `/vm.m_call` message containing
  `caller`, `send`, `pkg_path`, `func`, and string `args`. Deposits attach
  `<microGnot>ugnot`; withdrawal amounts are converted to microGNOT without
  floating-point arithmetic. A synchronous in-flight guard blocks duplicate
  submissions. Before each request the app re-reads the selected account and
  network. A transaction is accepted only when Adena reports a successful
  response envelope and both `checkTx.code` and `deliverTx.code` are zero; the
  hash and height are read from `DoContract().data`.
- Read-only calls use Gno's `abci_query` JSON-RPC method with
  `vm/qeval_json` and the documented `<pkgpath>.<expression>` data form.
  Returned Amino `TypedValue` fields decode fixed-width integers from `N` and
  Gno `int` values from `V.StringValue`; malformed values are rejected rather
  than defaulted. The RPC omits numeric payloads for zero-valued primitives;
  these canonical omitted zero values decode as zero. Guardian addresses are
  collected from the returned value/object graph, with nil slices treated as
  empty.
- The transaction code path is wired to the exact realm exports, but has not
  been successfully signed or broadcast through Adena on Onyx. Browser
  connection currently fails during `AddEstablish` with error 9000 before an
  approval popup appears. Unit tests use mock wallet responses and do not
  broadcast transactions. The CLI-assisted demonstration instructions are in
  [the hackathon demo guide](hackathon-demo.md).
- The realm does not expose a recent-activity feed or remaining recovery
  block counts. The UI states these limitations rather than synthesizing
  activity or a countdown.
