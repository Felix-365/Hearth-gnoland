# Hearth

Hearth is a self-custody native-GNOT vault for Gno.land. It addresses the risk
of losing access to assets when a single owner key is lost by allowing a
configured guardian threshold to recover vault ownership after an on-chain
challenge delay.

The project contains the Gno realm and contract tests, plus a React frontend
that reads live realm data through the Onyx RPC.

## Technology

- Gno realm and local development toolchain
- Gno RPC
- React, TypeScript, and Vite frontend
- Adena wallet integration (currently failing before the approval popup;
  details and the CLI-assisted demo workflow are documented below)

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

## Onyx testnet deployment

- Chain ID: `onyx-1`
- RPC: <https://rpc.onyx.testnets.gno.land:443>
- Realm path: `gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth`
- Realm page: <https://gno.land/r/g16ytrevvtscek93vpyy3qq93nns6hc54myaskvt/hearth>

The realm path was confirmed on Onyx by a read-only RPC query on 2026-12-11.
See [the demo and submission guide](docs/hackathon-demo.md) for the observed
on-chain state, safe CLI workflow, and evidence checklist.

## Development

See [Local development](docs/local-development.md) and [Architecture](docs/architecture.md).

## Frontend

The frontend lives in `frontend/`. It reads vault state from Onyx without
inventing data. The Recovery page's owner-address lookup can be used for
read-only inspection without connecting a wallet. Transaction signing through
Adena is currently unavailable: `AddEstablish` fails with error 9000 before an
approval popup appears. Do not treat the wallet integration as working.

For a no-wallet walkthrough, run the frontend and open
`http://localhost:5174/?demo=1` (or append `?demo=1` to the Vite URL it prints).
This isolated route is labelled **DEMO MODE — SIMULATED DATA** and only changes
deterministic local sample state; it makes no RPC calls and submits no
transactions. Demo values are not Onyx data or evidence of an on-chain action.

For the hackathon demonstration, inspect live state in the frontend and use the
documented WSL `gnokey` templates for CLI-assisted contract interactions.
Templates are simulation-only and no transaction is submitted automatically.
See [Frontend](docs/frontend.md) and the [demo and submission guide](docs/hackathon-demo.md).
