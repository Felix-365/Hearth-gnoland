# Local Development

## Primitives

- Ubuntu under WSL 2
- Gno `v1.8.1`
- `gnodev` RPC: `127.0.0.1:26657`
- `gnoweb`: `http://127.0.0.1:8888`
- Chain ID: `dev`

## Gno tools

```bash
GNOROOT="$HOME/.gno/src/gno" "$HOME/.gno/bin/gno" version
"$HOME/.gno/bin/gnokey" version
"$HOME/.gno/bin/gnodev" --help
"$HOME/.gno/bin/gnoweb" --help
```

## Realm

```bash
cd ~/hearth/realm
GNOROOT="$HOME/.gno/src/gno" "$HOME/.gno/bin/gno" fmt ./...
GNOROOT="$HOME/.gno/src/gno" "$HOME/.gno/bin/gno" lint ./...
GNOROOT="$HOME/.gno/src/gno" "$HOME/.gno/bin/gno" test ./...
GNOROOT="$HOME/.gno/src/gno" "$HOME/.gno/bin/gnodev" local \
  -root "$HOME/.gno/src/gno" .
```

The realm package path is
`gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth`. The local node
exposes RPC on `127.0.0.1:26657` and Gnoweb on `127.0.0.1:8888`. Stop `gnodev`
with `Ctrl+C`.

## Vault call behavior

- `CreateVault()` creates the caller's only vault.
- Add guardians with `AddGuardian(guardian)` and set a threshold with
  `SetThreshold(threshold)`. A threshold of zero disables recovery.
- Deposit using a direct signed call that attaches UGNOT to `Deposit()`.
- Withdraw with `Withdraw(destination, amountInUgnot)`.
- A registered guardian proposes recovery with
  `InitiateRecovery(vaultOwner, newAddress)`; it returns a request ID and the
  proposer counts as one approval. Guardians approve using
  `ApproveRecovery(vaultOwner, requestID, newAddress)`. Each approval must
  match both ID and destination. A new proposal replaces an unapproved one and
  resets its approvals.
- When the threshold is reached, withdrawals lock immediately. The current
  owner can cancel using `CancelRecovery()`. Anyone can complete using
  `CompleteRecovery(vaultOwner)` after 100 blocks, but the request expires 500
  blocks after reaching threshold and then withdrawals resume. A cancellation
  or timeout starts a 100-block cooldown during which withdrawals work but a
  new request cannot be initiated.
- Read-only queries include `VaultExists`, `VaultOwner`, `Guardians`,
  `RecoveryThreshold`, `VaultBalance`, and `RecoveryStatus` (pending state,
  request ID, approvals, destination, completion eligibility, withdrawal
  lock, expiry, and cooldown).

The local realm development account and mainnet deployment wallet are separate.
Do not use local development keys or local test accounts on mainnet.
