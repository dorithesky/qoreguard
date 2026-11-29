# Submission copy — Build Before Q-Day

Paste-ready text for the project form on `build.qorechain.io`. Everything below
describes only what the repository and the testnet actually contain.

## Basic fields

| Field | Value |
| --- | --- |
| Project name | QoreGuard |
| Category | Post-Quantum AI Agents |
| Team | pickle-scout (solo) |
| Licence | Apache-2.0 |
| Repository | https://github.com/dorithesky/qoreguard (see docs/EVIDENCE.md until published) |
| Video | `demo/qoreguard-demo.mp4` (uploaded to the submission form) |
| Featured image | `docs/cover.png` |
| Network | QoreChain testnet `qorechain-diana` (EVM chain ID 9800) |
| Testnet addresses used | owner (eth-native) `qor1qj002t0yrrwud08geqww0r5f56tgu09rqjxqcd` / `0x049Ef52DE418DDC6Bce8c81ce78E89A6968e3Ca3`; relayer `qor1zcsp7xup7y08czmc9z563x0qk3q6sm5827ftf8`; vendors `0x305e5935929844bECA43aB6376226a7916A2d129`, `0xdB4a4925451FbCa4183Ea435ef29E4EF24fCF07D` |
| Special award | Best AI-Native Build (`AI_USAGE.md`) |

## Short description (one line)

An AI treasury agent whose spending limits, payee allowlist and policy are
enforced on chain — and whose policy can only be changed with the owner's
ML-DSA-87 signature, verified by QoreChain's `pqcVerify` precompile.

## Long description

An AI agent that pays bills needs a wallet, and a wallet needs limits that
survive the agent: a stolen key, a prompt-injected invoice, a bug in the
planner. QoreGuard puts those limits where the agent cannot reach them.

**Gate 1 — the account's own rules.** The agent is a linked ed25519 key on the
owner's QoreChain account (`MsgRegisterAuthenticator`) with `send` and `evm`
permissions only, a spending rule of 0.6 QOR per call and 1.5 QOR per day in
`uqor` and fUSD, and an `allowed_evm_calls` list naming exactly two functions on
one contract. Even with the agent's key, an attacker can pay registered vendors
within one day's cap and nothing else: no transfers, no other contracts, no
deployment. The owner's ML-DSA-87 key never leaves the owner's side; the agent's
relayer submits and pays the fee.

**Gate 2 — the business policy.** `QoreGuardTreasury.sol` holds the vendor
allowlist, per-vendor per-transaction and daily caps, and a treasury-wide daily
cap. Payments arrive as `msg.value` and are forwarded in the same transaction, so
the chain sees the real outflow that gate 1 bounds. Every payment and its
invoice commitment is an event.

**The post-quantum part.** Adding a vendor, changing a cap, or approving one
payment above a cap requires a fresh ML-DSA-87 (FIPS 204) signature from the
owner over a message that binds the domain, chain id, contract, action, payload
and a monotonic nonce. The contract checks it on chain: `pqcKeyStatus` for the
registered, proven key, then `pqcVerify` (`0x…0a01`) for the signature. An
attacker who has recovered the owner's classical ECDSA key — the Q-Day scenario
this fest is named for — cannot add a payee, raise a cap, or move money: those
paths need a key that quantum computers do not have.

**Invoices are authenticated, not trusted.** Each vendor signs its invoice with
an ed25519 invoice key registered for it in the mandate. The agent verifies the
signature before it builds anything, and the payment's on-chain memo is a
commitment to that exact signed invoice. The demo includes a tampered invoice
whose amount changed after signing; it is refused before a transaction exists.

**Three more rails on the same account.** QoreSeal: every signed invoice is
encrypted to the owner's ML-KEM-1024 key (`msg.pqc.register_kem_key`, 1,568
bytes read back identical), and only the archive digest is public
(`qg:seal-archive:v1:19527ac1…`). QoreSign: an over-cap invoice (250,000 uqor
against a 200,000 uqor cap) is approved by the owner as a Sign-In-With-QoreChain
message, verified with `verify_siwq(require_pq=True)` against the ML-DSA-87 key
registered on chain, then settled through `payWithApproval`; a doubled amount or
a replayed nonce is refused. fUSD: the agent pays a 500 fUSD invoice itself on
the native lane under the same spending rule, which now lists the token denom,
and the treasury obtained those tokens from a swap in pool 2.

**Proof, not adjectives.** 58 Foundry tests, 15 invariants over a 9-action
handler, 100% of lines, statements, branches and functions, and 22/22 mutants
killed (`python scripts/mutate.py`); a QoreScan CBOM (CycloneDX 1.6) with DORA
and NIS2 mappings in `docs/`; a daily GitHub Actions run that re-executes
`forge test` and `python verify.py` on a machine we do not control, with no
secret configured.

**One invoice, one payment.** The treasury contract records every invoice it
settles (`paidInvoices`, keyed by `qg-inv:v1:<vendorId>:<invoiceId>`) and both
lanes consult it before moving value: the agent's `pay` and the owner-approved
`payWithApproval`. Two requests for the same invoice — from a retry, from a
second agent, from a restarted app, or across the two lanes — produce one
deposit and one `InvoiceAlreadyPaid` revert, checked before any cap or
signature. The agent's journal skips a settled invoice on restart as well; the
contract is what makes that a guarantee rather than a habit. `demo/guard.json`
holds six attempts on two invoices and the vendor's balance, and `verify.py`
reproduces the refusal with a live `eth_call`. Currency is part of the same
contract with the reader: an invoice is read in its own denom, so a 500 fUSD
invoice is 500 fUSD in the invoice list, the ledger and the receipt
(`demo/receipts.json`) — never a QOR number nobody paid.

**A judge can press it.** `web/lab.html` runs eight refusals in the browser as
`eth_call`s — over-cap, unknown vendor, forged ML-DSA-87 signature, memo ≠ value,
stale approval nonce, a non-owner sender, a one-byte signature, an invoice that
is already settled — and verifies the
owner's recorded hybrid signature against the key the chain holds, refusing a
changed byte. The page holds no key, so it can only ask. `web/qorex.html` detects
QoreX with `@qorechain/qorex-types`, reads the account and its on-chain key
status with `native.getKey`, and reports the wallet's own refusal of
`signArbitrary` verbatim rather than hiding it; the verification half is live.

**What the demo shows on testnet** (every hash in `docs/EVIDENCE.md`): the
owner's ML-DSA-87 key registered with a proof of possession; a deployment EVM
window of one transaction, then a target-scoped admin window; two vendors
registered through PQ-signed calls the contract verified with `pqcVerify`; the
agent linked with `send`+`evm`, 0.6 QOR/tx, 1.5 QOR/day and two allowed
selectors; seven QOR payments and two fUSD invoices settled; policy refusals
that are mined transactions (two vendor-cap refusals, the chain's own per-call
limit, a vendor daily-cap refusal, four `InvoiceAlreadyPaid` duplications, a
tampered invoice stopped before the chain); one owner-approved
exception that settled; a PQ-signed cap change; a revocation after which the
chain answers `linked key is unbound or revoked`; and a Q-Day attempt where the
owner's classical key submits a `setTreasuryCap` with a forged PQ signature —
mined at block 10987003 (450,000 gas), reverted `BadPqcSignature`, policy
unchanged, and re-checked by name on every run. `python verify.py` re-checks 47 of these
facts read-only with no keys, and `docs/JUDGES.md` is the five-minute tour.

**Why this is AI-native.** The build itself used an AI workflow (documented in
`AI_USAGE.md`), and the design keeps AI out of the trust path: the agent may be
wrong, and the chain does not care.

## Tags

`post-quantum`, `ML-DSA-87`, `agents`, `account-abstraction`, `spending-limits`,
`Solidity`, `Python`, `qorechain-diana`
