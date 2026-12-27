import type { NativeNodeConfig } from "../services/backend.vibe"

const fullClientFields = [
  "datadir",
  "storageEngine",
  "cacheMb",
  "historyRetention",
  "era1Dir",
  "genesisAllocPath",
  "allowEngineMethods",
] as const satisfies readonly (keyof NativeNodeConfig)[]

/** @throws {never} */
export function firstFullClientField(config: NativeNodeConfig) {
  return fullClientFields.find((field) => config[field] !== undefined)
}
