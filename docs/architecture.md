# Hearth Architecture

The vault foundation is one Gno realm with a React client. The intended data
path is:

```text
React frontend <-> Gno RPC <-> Hearth realm
```

Adena is the browser signer; this repository never stores wallet keys or seed
phrases. The production realm path is the configured address-based mainnet
namespace. The frontend reads through the public Gno.land mainnet RPC and
submits contract calls only after a connected wallet approves them in Adena.
The Onyx deployment is separate and does not provide mainnet state. Mainnet
publication readiness is documented in [mainnet deployment readiness](mainnet-deployment.md).

## Realm behavior

- Each authenticated caller can create one vault. Mutating owner operations
  derive the owner from `cur.Previous().Address()` and do not accept an owner
  address as proof of authorization.
- A vault stores its guardian list, threshold, recovery request, and internal
  UGNOT accounting balance. UGNOT is the only supported asset.
- Deposits require a direct user call with a positive UGNOT-only transaction
  send. Withdrawals use the realm banker to send actual UGNOT from the realm;
  owners can withdraw without guardian approval.
- A guardian proposes a destination and their initiation counts as one
  approval. Each proposal gets a monotonically increasing request ID; further
  approvals must match both that ID and its destination. A guardian may replace
  an unapproved proposal; doing so discards its approvals. Once threshold is
  reached, the request cannot be replaced.
- Reaching threshold locks outgoing withdrawals immediately. Deposits remain
  available. Completion is permissionless after a 100-block challenge delay,
  and only until the request expires 500 blocks after threshold approval. The
  current owner can explicitly cancel at any point before completion; that
  clears approvals and unlocks withdrawals. Cancellation or timeout starts a
  100-block recovery cooldown: withdrawals remain available and guardians
  cannot initiate a new request during this interval. Guardian/threshold
  changes clear an unapproved proposal, but an approved recovery must first be
  explicitly canceled or expire.
- Expiry prevents a single request from freezing funds indefinitely and
  restores withdrawals. After the cooldown a later guardian quorum may propose
  a new request, so repeated malicious threshold approvals can cause recurring
  bounded freezes, but cannot keep withdrawals continuously locked. A
  sub-threshold malicious proposal cannot lock funds, but guardians can
  replace one another's unapproved proposals and cause nuisance. Guardians are
  a trust boundary: a malicious threshold can approve a hostile destination,
  and the current owner must cancel it during the challenge window if they
  still control the wallet.
- An owner can no longer make an ordinary withdrawal to defeat a threshold-
  approved recovery. Explicit owner cancellation remains a veto while the
  owner retains access; this also means a compromised current wallet can
  cancel recovery. Completion does not require the old owner's signature.
- The waiting period is measured in blocks, not wall-clock time; elapsed real
  time depends on chain block production. Recovery cannot reclaim control of an
  external wallet and cannot protect funds if an attacker already controls the
  current owner's wallet.

The realm uses a single physical account for deposited UGNOT, with per-vault
balances tracked in realm state. Do not send coins directly to the realm
address without calling `Deposit`; such transfers are not credited to a
vault.
