import * as VoltaireAbi from "@tevm/voltaire/Abi"
import * as VoltaireHash from "@tevm/voltaire/Hash"
import * as VoltaireHex from "@tevm/voltaire/Hex"
import type { Abi, Hex, LogObject } from "../types.vibe"

interface AbiItemLike {
  readonly type: string
  readonly name?: string
  readonly inputs?: readonly { readonly type: string; readonly name?: string; readonly indexed?: boolean }[]
  readonly outputs?: readonly { readonly type: string; readonly name?: string }[]
}

export function voltaireEncodeFunctionData(
  abi: Abi,
  functionName: string,
  args: readonly unknown[] = [],
): Hex {
  const encoded = VoltaireAbi.encodeFunction(abi as never, functionName, [...args])
  return (typeof encoded === "string" ? encoded : VoltaireHex.fromBytes(encoded)) as Hex
}

export function voltaireDecodeFunctionResult(
  abi: Abi,
  functionName: string,
  data: Hex,
): unknown {
  const fn = (abi as unknown as readonly AbiItemLike[]).find(
    (item) => item.type === "function" && item.name === functionName,
  )
  if (!fn) {
    throw new Error(`Function "${functionName}" not found in ABI`)
  }
  const bytes = VoltaireHex.toBytes(data as never)
  const decoded = VoltaireAbi.Function.decodeResult(fn as never, bytes) as readonly unknown[]
  const outputCount = fn.outputs?.length ?? 0
  if (outputCount === 0) return undefined
  if (outputCount === 1) return decoded[0]
  return decoded
}

export function voltaireEncodeDeployData(
  abi: Abi,
  bytecode: Hex,
  args: readonly unknown[] = [],
): Hex {
  const ctor = (abi as unknown as readonly AbiItemLike[]).find((item) => item.type === "constructor")
  const inputs = ctor?.inputs ?? []
  if (inputs.length === 0) {
    if (args.length > 0) {
      throw new Error(`Constructor takes 0 arguments, got ${args.length}`)
    }
    return bytecode
  }
  const encoded = VoltaireAbi.encodeParameters(inputs as never, [...args] as never)
  const suffix = VoltaireHex.fromBytes(encoded).slice(2)
  return `${bytecode}${suffix}` as Hex
}

export function voltaireDecodeEventLog(
  abi: Abi,
  log: LogObject,
): { readonly eventName: string; readonly args: Readonly<Record<string, unknown>> } {
  if (log.topics.length === 0) {
    throw new Error("Cannot decode anonymous event log with no topics")
  }
  const topic0 = log.topics[0].toLowerCase()
  const dataBytes = VoltaireHex.toBytes(log.data as never)
  const topicHashes = log.topics.map((t) => VoltaireHash.fromHex(t as never))

  for (const raw of abi as unknown as readonly AbiItemLike[]) {
    if (raw.type !== "event" || !raw.name) continue
    const selector = VoltaireAbi.Event.getSelector(raw as never)
    const eventTopic = VoltaireHash.toHex(selector as never).toLowerCase()
    if (eventTopic !== topic0) continue
    const decoded = VoltaireAbi.Event.decodeLog(
      raw as never,
      dataBytes,
      topicHashes as never,
    ) as Record<string, unknown>
    return { eventName: raw.name, args: decoded }
  }
  throw new Error(`No matching event found in ABI for topic0 ${topic0}`)
}

export function voltaireDecodeParameters(
  types: readonly { readonly type: string }[],
  data: Hex,
): readonly unknown[] {
  const bytes = VoltaireHex.toBytes(data as never)
  return VoltaireAbi.decodeParameters(types as never, bytes) as readonly unknown[]
}

export function voltaireDecodeCustomError(
  abi: Abi,
  data: Hex,
): { readonly name: string; readonly signature: string; readonly args: readonly unknown[] } | undefined {
  const selector = data.slice(0, 10).toLowerCase()
  const fullBytes = VoltaireHex.toBytes(data as never)
  for (const item of abi as unknown as readonly AbiItemLike[]) {
    if (item.type !== "error" || !item.name) continue
    const errSel = VoltaireHex.fromBytes(VoltaireAbi.Error.getSelector(item as never)).toLowerCase()
    if (errSel !== selector) continue
    const signature = VoltaireAbi.Error.getSignature(item as never)
    const args = VoltaireAbi.Error.decodeParams(item as never, fullBytes) as readonly unknown[]
    return { name: item.name, signature, args }
  }
  return undefined
}
