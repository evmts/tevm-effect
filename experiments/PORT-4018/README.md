# PORT-4018: rehearsed fork simulation for `@tevm/effect/replay`

**Decision: EXPERIMENT.** On a synthetic local chain, repeating a swap preview at a new block takes one
network round trip instead of 20, with a predicted answer on screen in about 10 ms. First use does not
get faster unless the endpoint supports `eth_createAccessList`, and one adverse case gets slower.

## Who this is for

Developers building wallets, swap forms and transaction reviewers with `@tevm/effect/replay`. Their
users want to see what a transaction will do while they edit it and while blocks advance, in a browser
or a Worker, against an ordinary RPC endpoint.

`forkSimulate` already runs in those places and already reads unknown storage as zero to find several
missing keys per run. It still stops whenever the next address comes out of storage, and it forgets
everything between calls. The swap here takes 18 state rounds plus the chain ID and block header.

## Options compared

| | Idea | Result |
| --- | --- | --- |
| Today | Stock `forkSimulate` | One round trip per dependency level, every time |
| Best use of the current stack | `eth_createAccessList`, then one state round | Two round trips. The endpoint must offer the method |
| Rehearsal (`preview.ts`) | Run `forkSimulate` offline on remembered state, fetch what it read, run again | One round trip when the state path has been seen |

A native or GPU engine was not built: at 50 ms latency the wait is round trips, not execution.

## How it works

1. Run stock `forkSimulate` offline. Reads come from remembered values, or guesses if there are none.
   Its outcome is the `predicted` result.
2. Fetch every read it made in parallel, at the requested block.
3. Run again on the fetched values. If nothing else was read, that is the confirmed result. Otherwise
   repeat, and after three rounds let stock hydration finish.

Remembered and guessed values never enter a confirmed result. Reuse a `ForkMemory` for one endpoint only.
Treating remembered values as confirmed, as a deliberate break, makes four of the tests fail.

```ts
const memory = new ForkMemory()
previewSimulate(params, memory, { onPredicted, useAccessList: true }) // needs CallEngine and ReplayRpc
```

## Results

Published `@tevm/effect@2.0.1`, Node 22.24.0, 4 vCPU, 12 samples per arm, 50 ms injected per HTTP
request, batching client for every arm. Times are p50 in ms.

| Workload | Stock | Access list | Rehearsal | Rehearsal + list |
| --- | --- | --- | --- | --- |
| Swap, first use | 1091 | 134 | 986 | 117 |
| Swap, next block | 1103 | 144 | 70 | 70 |
| Swap, new amount | 1084 | 131 | 67 | 66 |
| Swap, new recipient | 1079 | 130 | 65 | 66 |
| Swap, new sender | 1077 | 129 | 169 | 172 |
| Swap, new pool | 1073 | 129 | 835 | 128 |
| Pointer chain that moves every block | 1469 | 109 | 1320 | 1319 |
| 60-item list, first use | 264 | 108 | 163 | 109 |
| 60-item list, next block | 264 | 108 | 57 | 58 |
| Burns all gas when state reads zero, first use | 328 | 235 | 591 | 642 |

The predicted result for the next block took 9.3 ms p50 and 14.4 ms p95. It is the previous block's
answer for the new input, so show it as provisional. On first use it is a guess: hide it unless
`guessedReads` is 0.

With 0 to 200 ms of added jitter, 6 connections and no batching, the next-block swap took 1236 ms against
3741 ms for stock and 1502 ms for the access list (5 samples). That profile timed out after four
workloads, so its other six are unmeasured.

The access list arm is flattered: the server answers from a cache and is not charged for execution.

## Against the thresholds

[`THRESHOLDS.md`](./THRESHOLDS.md) was written before the first timed run. The `useAccessList` option was
added after an early partial run showed first use was slow.

| ID | Outcome |
| --- | --- |
| T1 same confirmed results | Pass: 600 of 600 random calls, a third with traces |
| T2 next block | Pass: 70 ms, 15.7x stock, 2.04x access list |
| T3 predicted p95 | Pass: 14.4 ms |
| T4 swap reads | Pass: 45 to 49, stock 48 |
| T5 adverse latency | **Fail**: the gas-burn case is 1.8x stock at 50 ms and 2.75x at 10 ms |

SWITCH needs T5 fixed, for example with a compute budget for guesses, and the recorded public
transaction run described in the thresholds file. Neither has been done.

## Run it

```bash
npm install
npm test
npm run bench            # all profiles, more than 30 minutes
node bench.ts 12 0       # the table above
npm run demo
```

## Limits

- The contracts and chain are synthetic. No public endpoint or real transaction was tested.
- Only `forkSimulate` is covered, not `forkTraceTransaction`.
- Execution semantics were not checked against a second EVM. The swap output is checked against its formula.
- Like stock, header and state are read by block number, so a reorg between reads can mix two forks.
- The prototype is TypeScript. Moving it into the package means VibeLang and the repository's gates.
