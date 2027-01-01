# Decision thresholds, written before the first timed run

Workload: a router swap preview (proxy, router, pool, fee contract, two proxied tokens) on a local
JSON-RPC server with an injected 50 ms delay per HTTP request. All arms use the same batching client.

| ID | Requirement |
| --- | --- |
| T1 | Every confirmed result equals stock `forkSimulate` in the randomized test. |
| T2 | Repeat at a new block: p50 at most 90 ms, at least 3x faster than stock and at least 1.5x faster than `eth_createAccessList` prefetch. |
| T3 | Repeat: predicted result p95 at most 16 ms. |
| T4 | Swap workloads: at most 1.25x the state reads of stock. |
| T5 | No adverse workload has a p50 more than 1.25x stock. |

- Any failure of T1: STAY.
- T2 fails: STAY.
- T1 and T2 hold: EXPERIMENT.
- SWITCH additionally needs T3 to T5 and the same T1 and T2 result on at least 100 recorded public
  mainnet or Base transactions against two unmodified providers.
