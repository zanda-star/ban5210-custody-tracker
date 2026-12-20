# Supply-Chain Custody Tracker

BAN5210 / BA-MBA-602 Blockchain and Cyber Security for Business Applications, IE-2.
Scenario C: role-gated custody transfer of a physical consignment on an open testnet.

## What this repository contains

| Path | Purpose |
|---|---|
| `contracts/CustodyTracker.sol` | The deployed contract. Six-state workflow, four actor roles, carrier bond. |
| `contracts/CustodyTrackerV1.sol` | Pre-optimisation baseline. Never deployed; exists only to supply the "before" gas figure. |
| `contracts/mocks/` | Adversarial test doubles: a reentrant carrier and a value-rejecting beneficiary. |
| `test/CustodyTracker.test.js` | Functional, negative and adversarial suite. |
| `test/GasBenchmark.test.js` | Baseline versus optimised gas measurement. |
| `scripts/deploy.js` | Reproducible deployment and Etherscan verification. |
| `scripts/run-workflows.js` | Generates the operational evidence tables under `evidence/`. |
| `slither.config.json` | Static-analysis scope. |

## Prerequisites

Node.js 20 or later, npm 10 or later. Python 3.10 or later and `slither-analyzer` for static analysis.

## Reproducing every figure in the report

```bash
npm ci
npx hardhat compile
npx hardhat test                  # full suite, with the gas table
npx hardhat coverage              # branch coverage for the deployed contract
npx hardhat run scripts/run-workflows.js      # operational evidence, local chain
pip install slither-analyzer
slither . --compile-force-framework hardhat --config-file slither.config.json
```

## Deploying to Sepolia

Secrets are read from the environment and are never committed. Copy `.env.example` to `.env`
and populate it; `.env` is listed in `.gitignore`.

```bash
cp .env.example .env
npx hardhat run scripts/deploy.js --network sepolia
npx hardhat run scripts/run-workflows.js --network sepolia
```

The evidence script needs seven distinct actor accounts. Set `DEPLOYER_MNEMONIC` rather than
`DEPLOYER_PRIVATE_KEY` so that all seven are derived from one seed; only the first account
needs faucet ETH, and the script tops up the others before it starts. A single private key is
sufficient for `deploy.js` alone.

`scripts/deploy.js` writes `deployments/sepolia.json` with the address, deployment transaction
hash, block number and constructor arguments, and calls `verify:verify` when
`ETHERSCAN_API_KEY` is set.

## Compiler note

The build environment used for this submission has no route to `binaries.soliditylang.org`.
`hardhat.config.js` therefore overrides `TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD` to resolve
solc 0.8.24 (commit `e11b9ed9`) from the locally installed `solc` npm package. On a machine
with normal network access the override is inert in effect: the same compiler version and
commit are used either way.

## Attribution

- OpenZeppelin Contracts v5 (`AccessControl`, `Pausable`, `ReentrancyGuard`), MIT, used unmodified.
- The pull-payment withdrawal pattern follows the Solidity documentation and Antonopoulos and Wood (2018).
- All workflow logic, the state machine, the bond mechanism and the crypto-shredding handler
  reference are original to this submission.

## Prohibited practices

No mainnet deployment. No hard-coded private keys. No committed secrets.
