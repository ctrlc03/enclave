# WEFT — Weighted Encrypted Federated Training

WEFT is a privacy-preserving federated learning example built on Interfold. **One training round
maps to one E3.** Each participant encrypts its quantized gradient vector under the committee's
threshold BFV public key and publishes it on-chain. The ciphernode committee homomorphically sums
the ciphertexts inside the secure process, then threshold-decrypts only the sum. The `1/n` FedAvg
scalar is applied in plaintext and the global model updated. No individual gradient is ever visible
to any single party — not to whoever opened the round, not to any ciphernode, not to the chain.

Original design and demo: [auryn-macmillan/weft](https://github.com/auryn-macmillan/weft).

## Project structure

```
examples/weft/
├── program/                      # Rust — the secure process
│   └── src/
│       ├── lib.rs                # fhe_processor: homomorphic gradient summation
│       └── encoding.rs           # fixed-point gradient encoding (Rust side of the parity pair)
├── circuits/                     # Noir — input-validity proof
│   ├── lib/src/gradient_bounds.nr  # the constraint: gradients inside the clamp
│   └── bin/{weft,fold}/            # app circuit + recursive fold
├── packages/
│   ├── weft-contracts/           # Solidity — FLAggregator (IE3Program) + Hardhat
│   └── weft-sdk/                 # TypeScript — encoding, encryption, proving, submission
├── coordinator/                  # TypeScript — E3 round lifecycle
├── client/                       # React frontend — narrated walkthrough, hospital station
├── scripts/
│   ├── run-round.ts              # Headless end-to-end round (requester + 3 hospitals)
│   ├── request-round.ts          # Opens a round only; hospitals submit from the browser
│   ├── submit-gradients.ts       # One hospital: encrypt, prove, publish (headless)
│   └── dev_*.sh                  # Local devnet orchestration
└── interfold.config.yaml         # Local ciphernode network
```

The client reuses CRISP's editorial design system — `client/src/design/editorial.css` is a copy of
`examples/CRISP/client/src/design/editorial.css`, rescoped from `.crisp-editorial` to
`.weft-editorial`. Style changes that are not WEFT-specific should land in CRISP first so the two
examples do not drift.

## How a round works

```
┌──────────┐   encrypted gradients   ┌──────────────┐    homomorphic    ┌────────────┐
│ Client 1 │────────────────────────▶│              │────── sum ───────▶│            │
│ Client 2 │────────────────────────▶│ FLAggregator │                   │ Ciphernode │
│ Client n │────────────────────────▶│  (on-chain)  │                   │ Committee  │
└──────────┘                         └──────────────┘                   └─────┬──────┘
                                                                              │
                                                                    threshold decrypt
                                                                              │
                                                                     ┌────────▼────────┐
                                                                     │    Requester    │
                                                                     │  ÷n, W -= lr·g  │
                                                                     └─────────────────┘
```

1. Anyone holding the fee token requests an E3, encoding the round configuration in `customParams`.
   There is no privileged coordinator: the round records no owner, and the plaintext aggregate is
   published on-chain for anyone to read. `FLAggregator.validate` checks it and pins it for the
   round.
2. Sortition selects a committee, which runs a DKG and publishes a threshold BFV public key.
3. Each client clamps, quantizes and encrypts its gradient vector, then calls
   `FLAggregator.publishInput`. The contract records the submission in a Merkle tree.
4. The secure process homomorphically sums every submitted ciphertext.
5. The committee threshold-decrypts the sum and Interfold publishes the plaintext.
6. The plaintext is decoded, divided by `n × S`, and applied as `W_new = W_old − lr · g`.

## Round parameters

Three constraints interact, and getting them wrong corrupts a round _silently_:

| Symbol | Meaning                                             | Source                                    |
| ------ | --------------------------------------------------- | ----------------------------------------- |
| `t`    | BFV plaintext modulus                               | the active preset — **never hardcode it** |
| `N`    | Ring degree = slots per ciphertext = max model size | the active preset                         |
| `S`    | Fixed-point scale: `grad_int = round(grad × S)`     | chosen per round                          |
| `G`    | Gradient clamp, fixed at `1.0`                      | `MAX_GRAD_ABS`                            |
| `n`    | Number of participating clients                     | chosen per round                          |

Presets, mirroring `crates/fhe-params/src/constants.rs`:

| Preset                   | `paramSet` | `t`       | `N`  | Use                    |
| ------------------------ | ---------- | --------- | ---- | ---------------------- |
| `INSECURE_THRESHOLD_512` | 0          | 100       | 512  | local development only |
| `SECURE_THRESHOLD_8192`  | 1          | 1,000,000 | 8192 | production             |

### Overflow safety

Negative gradients are stored in two's complement modulo `t`: `-x` becomes `t - x`. That makes the
aggregate readable only while it stays inside `(-t/2, t/2)`:

```
n × S × G  <  t / 2
```

Past that bound the sum wraps and the decoder returns a confidently wrong sign — no error, just a
corrupted model. The invariant is enforced in three places: `FLAggregator.validate` (on-chain, at
request time), `validate_overflow_invariant` (Rust), and `validateOverflowInvariant` (TypeScript).

The dev preset's `t = 100` leaves very little headroom — 3 clients cap out at `S = 16`, i.e.
gradient precision of ±0.06. That is fine for wiring things up, but any meaningful training run
needs `SECURE_THRESHOLD_8192`, where 10 clients support `S = 32768` (precision ±3×10⁻⁵). Call
`resolveScaleFactor()` (or the contract's `maxScaleFactor`) rather than picking `S` by hand.

### Single-ciphertext (v1)

A model must fit in one ciphertext: **`modelSize ≤ N`**. Interfold's decryption path deserializes
the published ciphertext output with a single `Ciphertext::from_bytes`, so a multi-ciphertext output
would not survive threshold decryption. Larger models need one E3 per chunk, which v1 does not
implement.

### Division is not homomorphic

The `1/n` FedAvg scalar is applied after decryption. BFV supports exact integer arithmetic only; a
fractional plaintext scalar has no inverse in `Z_t`.

## Prerequisites

- [Rust](https://rust-lang.org/tools/install/) — see the repo's `rust-toolchain.toml`
- [Foundry](https://getfoundry.sh)
- Node.js ≥ 22 and [pnpm](https://pnpm.io)
- The `interfold` CLI matching your dev profile

## Running the tests

```bash
pnpm install                # from the repo root

cd examples/weft
pnpm test:rust              # secure process + encoding, incl. a real BFV round
pnpm test:sdk               # encoding, Rust/TS parity, witness derivation vs real encryption
pnpm test:contracts         # FLAggregator against a mock Interfold
pnpm test:circuits          # the gradient-bounds constraint, incl. three attack cases
pnpm typecheck
```

`pnpm test` runs the first three.

`test:contracts` includes an integration test that puts a **real** proof through the **generated
Solidity verifier** (`tests/bounds-proof.test.ts`), using a committed fixture in
`tests/fixtures/bounds-proof.json`. Every other contract test stubs the verifier, since proving
takes ~90s — so that one test is the only place a public-input encoding mismatch between the SDK and
the contract would surface. Regenerate the fixture after any circuit change.

Rebuilding the proof stack (only needed after changing a circuit) also regenerates the on-chain
verifier:

```bash
pnpm compile:circuits       # compiles the stack, writes packages/weft-contracts/contracts/WeftVerifier.sol
pnpm compute:vk-hash        # paste into circuits/bin/fold/src/main.nr, then recompile
```

## Running a round on a devnet

### One-time setup

Both steps are slow but only needed once.

```bash
# From the repo root. ~30-60 min. See "Circuits must be built from this checkout" below
# for why this is not optional.
pnpm build:circuits --preset insecure-512 --committee minimum

# Install the CLI from this checkout, so the node binary matches those circuits.
cargo install --locked --path crates/cli
```

Check they agree whenever you pull:

```bash
interfold rev            # must match...
git rev-parse --short HEAD
```

A stale CLI decodes `E3Requested` as an unknown log and the nodes sit silently doing nothing.

### Start the stack

```bash
cd examples/weft
pnpm dev:all
```

Five processes under `concurrently`:

| Pane      | What it does                                                        |
| --------- | ------------------------------------------------------------------- |
| `EVM`     | anvil on :8545                                                      |
| `CIPHER`  | deploys the stack, then starts and registers 5 ciphernodes          |
| `PROGRAM` | the secure process, in dev mode (no zkVM -- real FHE, mocked proof) |
| `SERVER`  | coordination server on :8080 -- aggregates and publishes the output |
| `CLIENT`  | the frontend on http://localhost:3000                               |

The deploy rewrites `interfold.config.yaml` and `client/.env` with the freshly deployed addresses,
so nothing needs copying by hand. `CIPHER` signals readiness through `/tmp/weft_ciphernodes_ready`;
the other panes wait on it. Wait for the five `License Bond` lines and
`Local: http://localhost:3000/` -- about two minutes.

### Run a round, in the browser

Open http://localhost:3000, connect a wallet, and press **Start a round**. Or from a shell:

```bash
pnpm demo:request
```

Committee formation and the DKG take **6-15 minutes** depending on machine load, and produce no
on-chain signal while they run. The page sits at "Committee & key generation"; it is not stuck.
Watch the `CIPHER` pane for `generated proof ... c2ab_fold` / `c3_fold` lines.

Once the key is published, connect as each hospital and press **Encrypt & publish**. The UI decides
which hospital you are purely from the connected address, so switching accounts in the wallet is how
you switch hospitals.

Each submission takes **~90 seconds**: the gradients are encrypted in the browser and then proved in
range, five nested proofs deep. That currently blocks the tab. When the third lands the server
aggregates immediately -- but Interfold will not accept the aggregate until the input window has
closed, so the round completes at the **15-minute mark from when it was requested**, not when the
last hospital submits. The committee then decrypts and the page shows the recovered average under
"Update the shared model".

#### Wallet setup

Add the devnet as a custom network:

```
Name:      Anvil
RPC:       http://localhost:8545
Chain ID:  31337
Currency:  ETH
```

Then import these by private key. They are anvil's standard test accounts, derived from the
`test test test test test test test test test test test junk` mnemonic that `dev:all` passes on the
command line -- publicly known, and printed by anvil on every startup.

**Never send real funds to these addresses.**

| Role               | Address                                      | Private key                                                          |
| ------------------ | -------------------------------------------- | -------------------------------------------------------------------- |
| Round requester    | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80` |
| St. Mercy General  | `0x976EA74026E726554dB657fA54763abd0C3a0aa9` | `0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e` |
| Eastside Medical   | `0x14dC79964da2C08b23698B3D3cc7Ca32193d9955` | `0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356` |
| Pacific University | `0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f` | `0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97` |

Account 0 is the one that can press **Start a round**, only because the deploy mints the fee token
to it -- any funded address could. The hospitals are accounts 6, 7 and 8.

If you connect an account with no fee tokens, the card shows the quote against your balance and
disables the button rather than letting you sign. Note that `approve` succeeds regardless of
balance, so an unfunded account that got past that check would only fail at `request`.

Do not import accounts 1-5 -- those are the ciphernodes. They sign continuously, and a second wallet
tracking the same address will fight them for nonces.

MetaMask caches nonces across chains, and every `dev:all` is a fresh one. If a transaction hangs or
reports a nonce error, use Settings -> Advanced -> _Clear activity tab data_ for that account.
Expect to do this after each restart.

### Run a round, headless

Requester plus all three hospitals in one script:

```bash
pnpm demo
```

Or drive one hospital against a round that is already open:

```bash
HOSPITAL=0 pnpm submit
```

### Tearing down

`Ctrl-C` on `dev:all` stops every pane. If something is left over:

```bash
pkill -f "interfold start|interfold nodes|e3-support-scripts-dev|anvil|vite"
rm -f /tmp/weft_ciphernodes_ready
```

Each run redeploys from scratch, so leftover chain state never matters.

### Individual panes

```bash
pnpm dev:evm          # anvil
pnpm dev:ciphernodes  # deploy + ciphernodes
pnpm dev:program      # secure process
pnpm dev:server       # coordination server
pnpm dev:frontend     # client
```

### What a successful round looks like

```
CIPHER   ... generated proof (14624 bytes) for c3_fold      <- DKG working
SERVER   E3 0: committee key published, expecting 3 client(s)
SERVER   E3 0: 3/3 gradients received
SERVER   E3 0: aggregating (all clients submitted)
SERVER   E3 0: handed to the secure process, awaiting callback
SERVER   E3 0: aggregate ready; holding 214s until the input window closes
SERVER   E3 0: ciphertext published -- committee will now decrypt
```

The `holding …s` line is expected, not a stall -- see
[The coordination server](#the-coordination-server).

On-chain stage should reach 5:

```bash
cast call <INTERFOLD_ADDRESS> 'getE3Stage(uint256)(uint8)' 0 --rpc-url http://localhost:8545
# 3 = key published, 4 = aggregated, 5 = complete
```

A verified run recovers the average to within the quantization bound `1/S` -- with `S = 16` that is
6.25e-2, and a real run measured 1.7e-2.

### Circuits must be built from this checkout

`pnpm dev:ciphernodes` refuses to start unless `dist/circuits/<preset>/<committee>/` exists at the
repo root:

```bash
pnpm build:circuits --preset insecure-512 --committee minimum
```

That takes 30-60 minutes, but only once per preset/committee.

`interfold noir setup` downloads circuits for the CLI's _released_ version. If your `interfold`
binary was built from a source tree that has moved past that release, the two disagree, and the
failure is both deep and unhelpful: the decryption-share circuit rejects parameters the binary
supplies, every node fails identically, and the round dies at threshold decryption with
`DecryptionInvalidShares` -- long after the part that actually broke.
`WEFT_ALLOW_RELEASE_CIRCUITS=1` skips the check if you know the versions match.

### If nodes go quiet right after a round is requested

Check that the installed CLI matches this checkout:

```bash
interfold rev
git rev-parse --short HEAD
```

A stale `interfold` binary decodes `E3Requested` as an unknown log and silently does nothing.
Rebuild with `cargo install --locked --path crates/cli` from the repo root.

## Input validity

Each submission carries a proof that the ciphertext encodes gradients inside the round's clamp.
Without it `publishInput` could only check that a payload is non-empty, and a participant could
publish an arbitrarily large gradient -- honestly, provably encrypted -- to drag the aggregate
wherever it liked. No on-chain check can catch that, because the payload is a ciphertext.

Five proofs go into one submission:

```
  ct0 --+
  ct1 --+--> user_data_encryption --+
  weft (gradient bounds) -----------+--> fold --> on-chain
```

`user_data_encryption` (shared with CRISP, from `circuits/bin/threshold`) proves the ciphertext is a
well-formed BFV encryption of some plaintext. `weft` proves that plaintext is inside the clamp.
Neither is worth anything alone -- the fold binds them by asserting both refer to the same
ciphertext and the same plaintext.

### Why the plaintext is witnessed

The encryption inputs contain `k1`, not the quantized gradients: `k1 = center_t([q*m]_t)`.
Multiplying by `q mod t` is a bijection on `Z_t` but destroys ordering -- at `t = 100, q = -7`, the
gradients `1, 2, 8` map to `-7, -14, 44`. So a bound on `|k1|` says nothing about `|m|`. The circuit
instead witnesses `m` and re-derives `q_mod_t * m - k1 = t * quotient`, bounding both `m` and the
quotient. See `circuits/lib/src/gradient_bounds.nr`.

### Cost

Proving takes about **90 seconds** on the insecure preset, measured in Node on a laptop:

| Stage                               | Time     |
| ----------------------------------- | -------- |
| Encryption halves (ct0, ct1)        | ~0.3s    |
| Gradient bounds                     | ~0.4s    |
| Binding into one encryption proof   | ~5s      |
| Fold                                | ~41s     |
| **Total** (incl. proving key setup) | **~88s** |

The fold dominates, and the gate counts (`bb gates`) say why:

| Circuit                    | Gates     |
| -------------------------- | --------- |
| `weft` (gradient bounds)   | 15,617    |
| `user_data_encryption_ct0` | 53,732    |
| `user_data_encryption`     | 1,508,371 |
| `weft_fold`                | 1,508,459 |

Recursive Honk verification is what costs; the bounds circuit is cheap because it is 512
coefficients times one linear assert and two range checks. In-browser will be slower again, and the
secure preset (N=8192) considerably more. Budget for it: `encryptGradients` takes an `onStage`
callback precisely because a submission is not an instant operation.

### What it does not cover

Range-bounding stops a participant submitting a gradient orders of magnitude too large. It does
**not** stop a well-formed, in-range but adversarially chosen gradient -- that needs
Byzantine-robust aggregation, which BFV cannot do at this multiplicative depth. "Input validity
proof" should not be read as "poisoning solved".

All three of the fold's public inputs come from contract state rather than the submitter --
`max_grad_int` and `quotient_bound` from the round's stored scale factor, and the public-key
commitment from `e3.committeePublicKey` -- so a proof made for a looser clamp, or under a different
committee's key, does not verify. A submitter controls only the proof bytes.

One gap remains in the wiring: only the insecure preset is plumbed through. `Q_MOD_T_MAGNITUDE` in
the contract and `qModTCentered` in the SDK's preset table are insecure-512 values.

The client-side clamp check in `deriveGradientWitness` is a courtesy, not the security boundary --
an attacker would simply not call it. `packages/weft-sdk/tests/soundness.test.ts` derives witnesses
by hand, the way a malicious client would, and confirms the circuit itself rejects both an
out-of-clamp gradient and a witness that misreports the plaintext.

### The coordination server

`server/` is what drives a round to completion, ported from `templates/default/server`. Nothing in
the browser can do this job: publishing the ciphertext output needs an operator key, and the secure
process calls back over HTTP to an address a page cannot offer.

Per round it notices the committee key, waits until every client has submitted, reads the published
ciphertexts off chain, hands them to the secure process, and publishes the output once the process
has called back _and_ the input window has closed.

One departure from the template: it starts aggregating as soon as `numClients` gradients are in,
rather than waiting for the input window to close. The template waits because it cannot know how
many clients to expect; WEFT pins `numClients` in the round config and `publishInput` rejects the
`numClients + 1`th submission, so once that many are in the input set is _closed_ -- no later input
can change the Merkle root the sum is computed over.

Computing early is safe. **Publishing early is not**, and this is the one piece of round timing that
surprises people:

```solidity
// InterfoldPricing.validatePublishCiphertext
if (nowTs < inputWindowEnd)
    revert IInterfold.InputDeadlineNotReached(e3Id, inputWindowEnd);
```

Interfold refuses the ciphertext output until the input window has closed. The guard is generic --
Interfold cannot know a program has a fixed participant count, and for an ordinary E3 an early
publish would let the compute provider censor inputs that had not landed yet. So the server sums
immediately and then _holds_ the publish until the deadline, retrying a few times to absorb block-
time drift. The FHE work overlaps the wait rather than following it, but the wait itself is
unavoidable.

The practical consequence: **a round completes at the input-window deadline, not when the last
client submits.** The window is set at request time and so must also outlast the DKG; see
`DEFAULT_INPUT_WINDOW_SECONDS` in `coordinator/src/round.ts`, overridable with
`INPUT_WINDOW_SECONDS`. The browser shows this as a live countdown, including an explicit "Aggregate
publishes in mm:ss" once every gradient is in, because the pause otherwise reads as a hang.

It keeps almost no state -- inputs and params are read from chain on demand -- so a restart
mid-round loses nothing but the pending timer.

Note that the ciphernode indexer matches
`InputPublished(uint256 indexed e3Id, bytes data, uint256 inputHash, uint256 index)` (four
parameters). WEFT emits three, as does CRISP -- program-level inputs are read by this server, not by
the nodes, so that is expected rather than a mismatch to fix.

## Other v1 scope

**Gradient bounds are proven; honest intent is not.** The clamp is enforced on-chain (see
[Input validity](#input-validity)), so a participant cannot submit a gradient orders of magnitude
too large. It can still submit a maximally adversarial one inside the allowed norm. That is the
intended threat model -- bounded influence, not honest influence -- and it is the reason the section
above insists "input validity proof" is not "poisoning solved".

Out of scope for v1:

- **Client allowlisting** — `submitted[e3Id][msg.sender]` stops replay within a round, but a Sybil
  can submit from fresh addresses up to `numClients`.
- **Differential privacy** — DP noise before encryption is a client-side concern and does not change
  the E3 logic.
- **Byzantine-robust aggregation** — coordinate-wise median needs multiplicative depth BFV does not
  have here.
- **Model distribution** — broadcasting updated weights to clients is out-of-band.
- **Gradient compression** — top-k and sub-16-bit quantization are compatible but absent.

## License

LGPL-3.0-only
