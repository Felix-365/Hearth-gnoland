# Hearth-gnoland

Hearth is a self-custody native-GNOT vault for Gno.land. It addresses the risk
of losing access to assets when a single owner key is lost by allowing a
configured guardian threshold to recover vault ownership after an on-chain
challenge delay.

The project contains the Gno realm and contract tests, plus a React frontend
that reads realm data through the Gno.land mainnet RPC.

## Technology

- Gno realm and local development toolchain
- Gno RPC
- React, TypeScript, and Vite frontend
- Adena wallet integration for user-approved Gno.land mainnet transactions

## How it works

- The vault holds native UGNOT and tracks each owner's accounted balance.
- The owner manages trusted guardian addresses and the recovery approval
  threshold.
- A registered guardian can propose a new owner. Once the threshold approves,
  withdrawals lock during the challenge period. Recovery can complete after
  the delay; requests expire, and cancellation or expiry starts a cooldown.
- The realm enforces authorization and sends actual UGNOT. The frontend does
  not simulate balances or transaction success.

See [Architecture](docs/architecture.md) for the recovery rules and trust
assumptions.

## Gno.land mainnet production target

- Chain ID: `gnoland-1`
- RPC: <https://rpc.gno.land:443>
- Gnoweb: <https://gno.land>
- Realm path: `gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth`
- Realm page: <https://gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth>

The realm path is the existing address-based namespace and has not been
changed. A read-only mainnet check on 2026-12-16 found the package absent;
the Onyx deployment is a separate chain and its vault state does not carry
over. See [mainnet deployment readiness](docs/mainnet-deployment.md) before
publishing, and [the historical Onyx demo guide](docs/hackathon-demo.md) for
testnet-only evidence.

## Development

See [Local development](docs/local-development.md) and [Architecture](docs/architecture.md).

## Frontend

The frontend lives in `frontend/`. It reads vault state from mainnet without
inventing data. The Recovery page's owner-address lookup can be used for
read-only inspection without connecting a wallet. The live app uses Adena for
user-approved contract transactions; test runs do not broadcast transactions.

For a no-wallet walkthrough, run the frontend and open
`http://localhost:5174/?demo=1` (or append `?demo=1` to the Vite URL it prints).
This isolated route is labelled **DEMO MODE — SIMULATED DATA** and only changes
deterministic local sample state; it makes no RPC calls and submits no
transactions. Demo values are not mainnet data or evidence of an on-chain action.

For the hackathon demonstration, inspect live state in the frontend and use the
documented WSL `gnokey` templates for CLI-assisted contract interactions.
Templates are simulation-only and no transaction is submitted automatically.
See [Frontend](docs/frontend.md) and the [demo and submission guide](docs/hackathon-demo.md).
