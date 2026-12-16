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
the live app, contact Adena or Gno.land mainnet, or submit transactions. Use
`/` for the normal frontend and its genuine read-only RPC integration.

## Network configuration

`src/config.ts` is the single source for the Gno.land mainnet RPC endpoint,
chain ID, gnoweb base URL, realm package path, and native denomination.
`index.html` publishes the `gnoconnect:rpc` and `gnoconnect:chainid` metadata.
The production network is `gnoland-1` at `https://rpc.gno.land:443`; gnoweb is
`https://gno.land`. The intended realm path is
`gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth`.

The frontend checks the RPC's `status` response and chain ID, then probes the
package with `vm/qpkg_json`. If the package cannot be queried, it shows an
unavailable state and disables transactions instead of supplying demo data.
On December 16, 2026, the configured mainnet RPC reported `gnoland-1`.
Read-only `vm/qpkgmeta_json` reported the intended Hearth package as absent,
so no mainnet vault reads or transactions are available until it is published.
The previous Onyx deployment and its vault state are not migrated to mainnet.
No transaction was sent during these checks.

Historical Onyx verification on December 11, 2026 found a deployed package
and a vault with 50,000 ugnot (0.05 GNOT) and threshold 2. That observation is
testnet-only, not mainnet state or a production readiness signal.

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
  `AddEstablish("Hearth", ["gnoland-1"])`, accepts Adena's documented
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
- A connected wallet session stores only a last-activity timestamp in
  `sessionStorage` and expires after 45 minutes of inactivity. On refresh,
  Hearth checks `GetAccount` and `GetNetwork` with Adena before restoring the
  account; the stored timestamp is not treated as proof of wallet permission.
  Account/network changes clear or reload the active vault state. No wallet
  credentials are persisted.
- Transactions use Adena `DoContract` with a `/vm.m_call` message containing
  `caller`, `send`, `pkg_path`, `func`, and string `args`. Deposits attach
  `<microGnot>ugnot`; withdrawal amounts are converted to microGNOT without
  floating-point arithmetic. Before each request the app re-reads the selected
  account and network and persists a non-sensitive transaction hold to prevent
  duplicate submissions after an ambiguous response. Adena's snake_case
  `check_tx`/`deliver_tx` commit response, compatible camelCase/code results,
  and hash-only response variants are parsed. Missing optional fields do not
  imply failure. An explicit CheckTx error is a submission failure; a
  DeliverTx error is an on-chain failure; a successful DeliverTx is confirmed.
  Hash-only or otherwise incomplete responses remain pending until checked.
- When a hash is available, Hearth queries mainnet `tx` with base64-encoded hash
  bytes. If transaction indexing cannot find it and Adena provided a block
  height, Hearth verifies the hash against the block's transactions and reads
  the matching `block_results` delivery result. Pending or unavailable RPC
  status is polled with increasing intervals for a configurable maximum of
  three minutes. The requests have a timeout and are cancelled on component
  unmount or account change. A final success or on-chain failure clears the
  transaction hold automatically and refreshes the relevant vault; unresolved
  status keeps the hold active and blocks retries. Manual verification and
  clearing are available only as fallbacks after the automatic checks stop.
- Read-only calls use Gno's `abci_query` JSON-RPC method with
  `vm/qeval_json` and the documented `<pkgpath>.<expression>` data form.
  The RPC wraps return values in a JSON object with a `results` array; the
  frontend unwraps that field before decoding Amino `TypedValue` values.
  Returned Amino fields decode fixed-width integers from `N` and
  Gno `int` values from `V.StringValue`; malformed values are rejected rather
  than defaulted. The RPC omits numeric payloads for zero-valued primitives;
  these canonical omitted zero values decode as zero. Guardian addresses are
  collected from the returned value/object graph, with nil slices treated as
  empty.
- The transaction code path is wired to the realm exports. It reports success
  only after a successful commit delivery or a mainnet transaction query confirms
  execution. Unit tests use mock wallet/RPC responses and do not broadcast
  transactions. The CLI-assisted demonstration instructions are in
  [the hackathon demo guide](hackathon-demo.md).
- The realm does not expose a recent-activity feed or remaining recovery
  block counts. The UI states these limitations rather than synthesizing
  activity or a countdown.

## Railway Website deployment

The frontend is a static React/Vite application. It calls the public
Gno.land mainnet RPC from the user's browser and uses Adena for wallet-approved
transactions; it does not require a backend service or database.

For Railway, create one **Website** service from
`Felix-365/Hearth-gnoland`, deploy the `main` branch, and set its root directory
to `/frontend`. Use `npm run build` as the build command and `dist` as the
static output directory. Select **Static site** (or leave Website type on
**Detected**); no start command is needed. Railway's Vite detection handles
the current app, whose page navigation is React state rather than pathname
routes. If pathname-based client routes are added later, configure
`index.html` as the Website fallback file.

No Railway environment variables are required. The mainnet RPC URL, chain ID,
realm path, and denomination in `src/config.ts` are public client settings,
not secrets. Wallet credentials are never part of the deployment. See
Railway's [Websites](https://docs.railway.com/websites) and
[monorepo](https://docs.railway.com/deployments/monorepo) documentation for
service and root-directory settings.
