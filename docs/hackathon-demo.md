# Hackathon Demo and Submission Guide

> Historical Onyx testnet instructions and evidence. These commands do not
> target production. Mainnet configuration and publication readiness are
> documented in [mainnet deployment readiness](mainnet-deployment.md).

## Isolated simulated frontend walkthrough

Start the frontend as described in [Frontend](frontend.md), then open the Vite
URL with `?demo=1` (the current desktop instance is
`http://localhost:5174/?demo=1`). This route is visibly labelled
**DEMO MODE — SIMULATED DATA** and provides a deterministic, local-only tour of
vault creation, a sample 1.25 GNOT deposit, guardians, a 2-of-2 threshold,
recovery approvals, a manually advanced challenge delay, and local completion.
Every sample identity and action is marked as simulated. The route does not
contact Adena or the Onyx RPC and cannot change deployed realm state.

Use `/` for the normal frontend and genuine read-only Onyx lookup. The live
Recovery view and this simulated route are deliberately separate: do not
present simulated values as RPC output. If Onyx is unavailable, state that
fresh live data could not be verified and use the labelled local walkthrough
only to explain the user journey.

## Verified deployment state

Read-only checks against `https://rpc.onyx.testnets.gno.land:443` on
2026-12-11 confirmed chain ID `onyx-1`, the deployed package
`gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth`, and an existing
vault for `g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt`. The RPC status response
reported height 1,778,458. Realm queries returned a balance of 50,000 ugnot
(0.05 GNOT), threshold 2, and no active recovery request. These are point-in-
time reads, not a guarantee of later state.

No transaction was signed or broadcast for this verification. The configured
realm and read-only state were queried directly from Onyx; the frontend uses
the same RPC integration.
Some later status, balance, and guardian queries timed out during final checks.
Retry the frontend lookup before recording the demo and show the RPC error if
the public endpoint remains unavailable; do not substitute saved or sample data.

## Safe demonstration workflow

1. For the user-journey walkthrough, open the isolated `?demo=1` route above.
   Show its demo label and explain that each displayed action is local only.
2. To show real deployed state, use `/`, confirm the RPC is available, and
   open **Recovery**. Enter the owner address and choose **Load vault**. Only
   present the returned balance, guardians, threshold, and recovery status as
   live after a fresh lookup succeeds.
3. Check the wallet status shown by the live frontend. A transaction is sent
   only after the user initiates it and approves it in Adena; do not claim a
   transaction occurred unless Adena reports successful execution.
4. If demonstrating a contract interaction, use the simulation-only
   `gnokey` templates below from WSL. This guide contains no live-broadcast
   command and no command was run to submit a transaction.
5. If a transaction is approved and submitted through Adena, record its
   reported hash and block. Reload the owner in the Recovery page and compare
   the resulting on-chain state. Do not present a simulation as a committed
   transaction.

## WSL `gnokey` call templates

These are templates only. Replace the placeholder key name and addresses with
the intended existing local key and public Gno addresses. Never put a password,
private key, or seed phrase in this file, a command, or chat. `gnokey` may ask
for the key password locally; if the intended key cannot be unlocked, stop and
resolve that separately rather than substituting another signer.

The function below retains `-simulate only`, which the installed `gnokey`
1.8.1 help describes as avoiding transaction broadcast. Do not remove that
option when using these templates:

```bash
GNOKEY="$HOME/.gno/bin/gnokey"
RPC="https://rpc.onyx.testnets.gno.land:443"
CHAIN_ID="onyx-1"
REALM="gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth"
KEY_NAME="REPLACE_WITH_EXISTING_GNOKEY_KEY_NAME"
OWNER="g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt"
GUARDIAN="REPLACE_WITH_REGISTERED_GUARDIAN_ADDRESS"
NEW_OWNER="REPLACE_WITH_NEW_OWNER_ADDRESS"
DESTINATION="REPLACE_WITH_GNOT_RECIPIENT_ADDRESS"

call_hearth() {
  "$GNOKEY" maketx call "$KEY_NAME" \
    -remote "$RPC" \
    -chainid "$CHAIN_ID" \
    -pkgpath "$REALM" \
    -broadcast=true \
    -simulate only \
    "$@"
}
```

Examples (run only the operation appropriate to the current on-chain state):

```bash
# Create only if this signer has no vault yet.
call_hearth -func CreateVault

# Deposit attaches native UGNOT; the amount below is 0.01 GNOT.
call_hearth -func Deposit -send 10000ugnot

# Owner operations.
call_hearth -func AddGuardian -args "$GUARDIAN"
call_hearth -func RemoveGuardian -args "$GUARDIAN"
call_hearth -func SetThreshold -args 2
call_hearth -func Withdraw -args "$DESTINATION" 10000

# Guardian/recovery operations. Use the actual request ID returned on chain.
call_hearth -func InitiateRecovery -args "$OWNER" "$NEW_OWNER"
REQUEST_ID="REPLACE_WITH_ON_CHAIN_REQUEST_ID"
call_hearth -func ApproveRecovery -args "$OWNER" "$REQUEST_ID" "$NEW_OWNER"
call_hearth -func CancelRecovery
call_hearth -func CompleteRecovery -args "$OWNER"
```

These CLI calls use the contract's real exports and only simulate. Check caller
authorization, vault state, recovery delays/expiry, available funds, and
simulated gas/deposit output. The live frontend submits a real transaction only
after a user initiates the action and approves it in Adena. Never use
`CreateVault` for an address that already owns a vault.

### Verify state after a future live transaction

- Preserve the transaction hash and block reported by the CLI.
- Use an Onyx explorer if it currently indexes the transaction. The public RPC
  reported transaction indexing disabled during this check, so do not rely on
  RPC transaction search being available.
- Independently verify the intended state change through a fresh
  **Recovery > Load vault** query or a direct `qeval_json` read from the
  configured RPC. For example, compare `VaultBalance(address("OWNER"))`,
  `Guardians(address("OWNER"))`, and `RecoveryStatus(address("OWNER"))` as
  relevant.
- Reload the owner address in the frontend after the transaction is committed.
  The page displays the RPC result; it does not optimistically fabricate a
  balance or success state.

## Tests and local development

From WSL, run realm checks in the `realm/` directory:

```bash
GNOROOT="$HOME/.gno/src/gno" "$HOME/.gno/bin/gno" fmt -diff ./...
GNOROOT="$HOME/.gno/src/gno" "$HOME/.gno/bin/gno" lint ./...
GNOROOT="$HOME/.gno/src/gno" "$HOME/.gno/bin/gno" test ./...
```

From `frontend/`, run the existing frontend suite and production build. The
build runs the TypeScript check before Vite:

```bash
npm test
npm run build
```

These local tests validate code and mocked frontend responses; they do not
prove that a wallet signed or broadcast a transaction on Onyx.

## Demo video outline (under three minutes)

- **0:00-0:25 — Problem:** explain the single-key loss risk and why trusted
  guardians can help recover ownership.
- **0:25-0:55 — Model:** show the deployed realm path and explain threshold
  approval, the challenge delay, expiry, and withdrawal lock.
- **0:55-1:35 — Frontend walkthrough:** use `?demo=1` to show the clearly
  labelled local sample journey. Do not describe the sample balance or
  approvals as live.
- **1:35-2:15 — Honest integration status:** show fresh Recovery-page data
  only if a new Onyx lookup succeeds. Report wallet and transaction status
  from the live app; explain that the demo journey is local-only, not an
  on-chain recovery.
- **2:15-2:50 — Tests and close:** show actual test/build output and summarize
  what is deployed versus what remains unavailable.

Do not show key files, wallet passwords, seed phrases, private keys, or
unredacted terminal history in the recording.

## Submission evidence checklist

- [ ] Short demo video (under three minutes) with the current wallet status
      stated accurately.
- [ ] Screenshot of `?demo=1` with the simulation label visible; keep it
      distinct from live Onyx evidence.
- [ ] If available, screenshot of the Recovery page showing a successful live
      Onyx lookup and its timestamp/context. Do not substitute demo state.
- [ ] Screenshot or link for the deployed realm page and exact realm path.
- [ ] Test output for `gno test ./...`, frontend tests, TypeScript check, and
      production build.
- [ ] If a live CLI transaction is later authorized and broadcast, include its
      actual hash, block, and independently queried post-transaction state.
- [ ] Keep simulations, UI mock test results, and committed on-chain actions
      clearly distinguished.
- [ ] Ensure screenshots and video contain no passwords, key material, seed
      phrases, or private-key files.
