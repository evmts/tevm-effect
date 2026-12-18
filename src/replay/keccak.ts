// Lazy @tevm/voltaire Keccak-256 loader for @tevm/effect/replay.
// Loaded on demand so importing @tevm/effect/replay (for pure helpers or with
// an injected ReplayKeccakLayer) does not require the optional @tevm/voltaire
// peer at module load time.

type HashHexFn = (hex: string) => Uint8Array

let cachedHashHex: HashHexFn | undefined

function bytesToHex(bytes: Uint8Array): string {
  let hex = "0x"
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, "0")
  }
  return hex
}

export async function hashHexWithVoltaire(hex: string): Promise<string> {
  if (cachedHashHex === undefined) {
    try {
      const mod = await import("@tevm/voltaire/Keccak256")
      if (typeof mod.hashHex !== "function") {
        throw new Error("@tevm/voltaire/Keccak256 does not export hashHex")
      }
      cachedHashHex = mod.hashHex as HashHexFn
    } catch (cause) {
      throw new Error(
        `Failed to load optional peer "@tevm/voltaire" for replay bytecode hashing. `
          + `Install @tevm/voltaire or provide a ReplayKeccakLayer implementation.`,
        { cause },
      )
    }
  }
  return bytesToHex(cachedHashHex(hex))
}
