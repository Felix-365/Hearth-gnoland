# Mainnet deployment readiness

## Target and package identity

- Network: Gno.land mainnet (`gnoland-1`)
- RPC: `https://rpc.gno.land:443`
- Gnoweb: `https://gno.land`
- Package path: `gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth`

The package path in `realm/gnomod.toml` is unchanged from the deployed Onyx
realm. Address-based namespaces are chain-specific state: this path does not
mean the package or any vault data already exists on mainnet. The package path
is derived from the namespace address, so confirm the existing deployment key
resolves to `g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt` before signing. Do not
publish under a different namespace without explicitly deciding that permanent
identity.

The realm source imports only Gno chain/runtime libraries and standard
libraries; it has no Onyx RPC, chain-ID, or testnet dependency. `hearth_test.gno`
uses the same path as a local test fixture. It does not publish or alter any
on-chain contract.

## Read-only mainnet preflight

On December 16, 2026, the public RPC status reported `gnoland-1`, and the gas
price query reported `1ugnot` per 1,000 gas. A package metadata query reported
the path above as `absent`. The `auth/accounts` query for its namespace address
returned no account, and `bank/balances` returned an empty balance (`0ugnot`).
Mainnet parameters report `code_submission_policy` as `inert`, with a package
approver set configured. An `addpkg` transaction will therefore queue an inert
package; it does not make the realm live. An authorized package approver must
review and submit a separate `enablepkg` transaction.

The public address from the existing local `gnokey` keybase matches the
configured namespace address. An exact `-simulate only` gas/storage estimate
could not be completed: `gnokey` requested the encrypted-key password in this
noninteractive session. The password was not requested or entered. No
deployment transaction was submitted.

The contract source file is 9,908 bytes. At the documented default storage
price of 100ugnot/byte, that is a rough source-only storage estimate of about
0.9908 GNOT, before package metadata and any other stored bytes. At the
observed gas-price floor, 10,000,000 gas corresponds to 10,000ugnot (0.01
GNOT); actual gas may be higher. Roughly 1.01 GNOT is only a planning baseline
for source storage plus one gas estimate, not a sufficient-funds guarantee.
Activation may add gas and storage costs. The exact costs for both `addpkg` and
`enablepkg` require separate `-simulate only` runs using their respective
signing keys and reviewed source. Keep additional unlocked GNOT available for
variance.

## Commands to run after key and funds are verified

Run from the `realm` directory with the existing deployment key name. First
simulate only; this does not broadcast a transaction:

```bash
RPC="https://rpc.gno.land:443"
CHAIN_ID="gnoland-1"
REALM="gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth"
KEY_NAME="REPLACE_WITH_VERIFIED_EXISTING_KEY_NAME"

gnokey maketx addpkg \
  -pkgpath "$REALM" \
  -pkgdir . \
  -chainid "$CHAIN_ID" \
  -remote "$RPC" \
  -gas-wanted 15000000 \
  -gas-fee 15000ugnot \
  -simulate only \
  "$KEY_NAME"
```

If the simulation succeeds, confirm its signer address, review the gas and
storage figures, and confirm the account has enough unlocked GNOT before
submitting `addpkg` with simulation-recommended limits:

```bash
gnokey maketx addpkg \
  -pkgpath "$REALM" \
  -pkgdir . \
  -chainid "$CHAIN_ID" \
  -remote "$RPC" \
  -gas-wanted "<SIMULATED_GAS_WANTED>" \
  -gas-fee "<SIMULATED_GAS_FEE>" \
  -max-deposit "<REVIEWED_STORAGE_DEPOSIT_CAP>" \
  "$KEY_NAME"
```

Replace every placeholder with reviewed values; do not run either command as
written. Because mainnet submission policy is inert, after `addpkg` verify the
package reports `inert` and arrange for an authorized mainnet package approver
to review the exact source. The approver must first simulate, then submit:

```bash
APPROVER_KEY_NAME="REPLACE_WITH_AUTHORIZED_APPROVER_KEY_NAME"

gnokey maketx enablepkg \
  -pkgpath "$REALM" \
  -pkgdir . \
  -chainid "$CHAIN_ID" \
  -remote "$RPC" \
  -gas-wanted 15000000 \
  -gas-fee 15000ugnot \
  -simulate only \
  "$APPROVER_KEY_NAME"
```

After that simulation succeeds and its gas/storage costs are reviewed, the
approver may submit `enablepkg` with the recommended limits:

```bash
gnokey maketx enablepkg \
  -pkgpath "$REALM" \
  -pkgdir . \
  -chainid "$CHAIN_ID" \
  -remote "$RPC" \
  -gas-wanted "<SIMULATED_ENABLE_GAS_WANTED>" \
  -gas-fee "<SIMULATED_ENABLE_GAS_FEE>" \
  -max-deposit "<REVIEWED_ENABLE_STORAGE_DEPOSIT_CAP>" \
  "$APPROVER_KEY_NAME"
```

Only after a successful `enablepkg` should the package report `live`. Verify
its exported functions through the mainnet RPC, then use
`https://gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth`.

## Funding gate

The verified namespace key currently has no mainnet account and no unlocked
GNOT, so the process is blocked at funding before any broadcast. Final
activation also requires an authorized approver. Do not use another wallet or
treat the Onyx balance as mainnet funding. No realm or vault state has been
migrated from Onyx.
