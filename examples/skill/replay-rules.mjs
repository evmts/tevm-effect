import { chainConfigForId, effectiveGasPrice, intrinsicGas, replayRulesAt } from "@tevm/effect/replay"

// Pure functions. They call no RPC endpoint and load no WASM engine.
const base = chainConfigForId(8453n)
console.log(base.name, base.isOpStack) // => Base true

// The fork rules for a block timestamp. 1720627201 is the Fjord activation on Base.
const rules = replayRulesAt(base, 1_720_627_201n)
console.log(rules.opFork, rules.evmFork) // => fjord cancun

// EIP-1559: min(maxFeePerGas, baseFee + maxPriorityFeePerGas).
console.log(effectiveGasPrice(10n, undefined, 30n, 2n)) // => 12n
console.log(effectiveGasPrice(10n, undefined, 11n, 2n)) // => 11n

// 21000, plus 16 for each non-zero calldata byte and 4 for each zero byte.
console.log(intrinsicGas(new Uint8Array([0, 1, 2, 0]), false, true, 0, 0, 0)) // => 21040n
