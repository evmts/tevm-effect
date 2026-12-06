// Claim before invoking native code so reentrant cleanup cannot free twice.
const closedHandles = new WeakSet<object>()

export function closeOnce(handle: { close(): void }): void {
  if (closedHandles.has(handle)) return
  closedHandles.add(handle)
  handle.close()
}
