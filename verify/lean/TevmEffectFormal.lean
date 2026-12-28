import TevmEffectFormal.RevertFrame
import TevmEffectFormal.Scope
/-
  TevmEffectFormal: Formal specification and machine-checked proofs for @tevm/effect.

  Verified properties (zero `sorry`, zero custom axioms, `-DwarningAsError=true`):
  1. `ZevmBackendMemory` snapshot/revert stack discipline (matching native `@evmts/zevm`):
     - Exact state restoration after arbitrary intervening mutations
     - Self-invalidation and newer-snapshot invalidation (`sid' ≥ sid`) on revert
     - Preservation of strictly older snapshots (`sid' < sid`) for nested reverts
     - Strict monotonicity of assigned snapshot IDs
     - Unknown snapshot revert is a pure no-op returning `false`
     - A successful rollback restores pre-scope state across all body outcomes
     - Nested releases preserve the first failure or interruption
  2. EIP-1559 `effectiveGasPrice` bounds (exact model of `src/replay/op-stack.vibe`):
     - `effectiveGasPrice ≤ maxFeePerGas` (under EIP-1559 validity `baseFee ≤ maxFeePerGas`)
     - `baseFee ≤ effectiveGasPrice`
     - `effectiveGasPrice ≤ baseFee + maxPriorityFeePerGas`
     - Exact equivalence with EIP-1559 spec `min maxFeePerGas (baseFee + maxPriorityFeePerGas)`
     - Monotonicity in `maxFeePerGas` and `maxPriorityFeePerGas`
     - Legacy fallback exactness (`gasPrice ?? baseFee`)
  3. Transaction `intrinsicGas` lower bounds (`≥ 21_000` call, `≥ 53_000` create).
  4. Revert frames: bounded word decoding, exact integer range and payload truncation.
-/

namespace TevmEffectFormal

/-! ## 1. `ZevmBackendMemory` Snapshot / Revert Stack Discipline -/

/-- Abstract EVM world state captured by `SnapshotRecord` in `src/testing/memory-backend.vibe`. -/
structure SnapshotEntry (State : Type) where
  id : Nat
  state : State
  deriving DecidableEq, Repr

/-- Machine state of the snapshot subsystem in `ZevmBackendMemory`. -/
structure SnapshotMachine (State : Type) where
  current : State
  nextSnapshotId : Nat
  snapshots : List (SnapshotEntry State)
  deriving DecidableEq, Repr

/-- Well-formedness invariant maintained by `ZevmBackendMemory`:
    every stored snapshot has a positive ID strictly less than `nextSnapshotId`,
    and snapshot IDs in the table are pairwise unique. -/
def WellFormed {State : Type} (m : SnapshotMachine State) : Prop :=
  (∀ e ∈ m.snapshots, e.id < m.nextSnapshotId) ∧
  (∀ e₁ ∈ m.snapshots, ∀ e₂ ∈ m.snapshots, e₁.id = e₂.id → e₁ = e₂)

/-- Initial snapshot subsystem state (`nextSnapshotId = 1`, empty table). -/
def SnapshotMachine.init {State : Type} (s0 : State) : SnapshotMachine State :=
  { current := s0, nextSnapshotId := 1, snapshots := [] }

theorem init_wellFormed {State : Type} (s0 : State) :
    WellFormed (SnapshotMachine.init s0) := by
  constructor <;> intro e hmem <;> cases hmem

/-- Lookup snapshot entry by numeric ID. -/
def lookupSnapshot {State : Type} (snaps : List (SnapshotEntry State)) (sid : Nat) :
    Option (SnapshotEntry State) :=
  snaps.find? (fun e => e.id == sid)

/-- Arbitrary EVM state mutation (balances, nonces, code, storage, mined blocks, time, etc.)
    does not disturb `nextSnapshotId` or previously captured deep-copied snapshots. -/
def mutateState {State : Type} (m : SnapshotMachine State) (f : State → State) :
    SnapshotMachine State :=
  { m with current := f m.current }

theorem mutateState_wellFormed {State : Type} (m : SnapshotMachine State) (f : State → State)
    (hwf : WellFormed m) :
    WellFormed (mutateState m f) :=
  hwf

/-- `zevm_snapshot` / `evm_snapshot`: capture current state under `nextSnapshotId` and increment. -/
def takeSnapshot {State : Type} (m : SnapshotMachine State) :
    Nat × SnapshotMachine State :=
  let sid := m.nextSnapshotId
  let entry : SnapshotEntry State := { id := sid, state := m.current }
  (sid, { m with nextSnapshotId := sid + 1, snapshots := entry :: m.snapshots })

/-- `zevm_revert` / `evm_revert`: restore saved state if `sid` exists and invalidate all
    snapshots with `id ≥ sid`. -/
def revertSnapshot {State : Type} (m : SnapshotMachine State) (sid : Nat) :
    Bool × SnapshotMachine State :=
  match lookupSnapshot m.snapshots sid with
  | none => (false, m)
  | some snap =>
    let remaining := m.snapshots.filter (fun e => decide (e.id < sid))
    (true, { m with current := snap.state, snapshots := remaining })

/-- A reset restores the genesis image and forgets all snapshots. The counter
    survives, so an ID issued before reset cannot refer to the next snapshot. -/
def resetMemory {State : Type} (m : SnapshotMachine State) (genesis : State) :
    SnapshotMachine State :=
  { current := genesis, nextSnapshotId := m.nextSnapshotId, snapshots := [] }

theorem reset_erases_history {State : Type} (m : SnapshotMachine State)
    (genesis : State) (id : Nat) :
    revertSnapshot (resetMemory m genesis) id = (false, resetMemory m genesis) := rfl

theorem reset_no_reuse {State : Type} (m : SnapshotMachine State)
    (genesis : State) (hwf : WellFormed m) (entry : SnapshotEntry State)
    (h : entry ∈ m.snapshots) :
    entry.id < (takeSnapshot (resetMemory m genesis)).1 :=
  hwf.1 entry h

/-- Value-only transfer between distinct accounts in the testing pool.
    A stale nonce or an unfunded transfer has no effect on either balance. -/
def settleValue (sender receiver value nonce expected : Nat) : Nat × Nat :=
  if nonce = expected ∧ value ≤ sender then (sender - value, receiver + value)
  else (sender, receiver)

theorem settle_conserves_value (sender receiver value nonce expected : Nat) :
    let after := settleValue sender receiver value nonce expected
    after.1 + after.2 = sender + receiver := by
  dsimp [settleValue]
  split <;> simp <;> omega

theorem unfunded_settlement_noop (sender receiver value nonce expected : Nat)
    (h : sender < value) :
    settleValue sender receiver value nonce expected = (sender, receiver) := by
  simp [settleValue, Nat.not_le.mpr h]

theorem wrong_nonce_settlement_noop (sender receiver value nonce expected : Nat)
    (h : nonce ≠ expected) :
    settleValue sender receiver value nonce expected = (sender, receiver) := by
  simp [settleValue, h]

theorem full_balance_settlement (sender receiver nonce : Nat) :
    settleValue sender receiver sender nonce nonce = (0, receiver + sender) := by
  simp [settleValue]

/-- A positive increase witnesses a funded transfer with the expected nonce. -/
theorem settlement_credit_iff (sender receiver value nonce expected : Nat) :
    receiver < (settleValue sender receiver value nonce expected).2 ↔
      nonce = expected ∧ value ≤ sender ∧ 0 < value := by
  by_cases h : nonce = expected ∧ value ≤ sender
  · rw [settleValue, ite_eq_left h]
    change receiver < receiver + value ↔ _
    omega
  · rw [settleValue, ite_eq_right h]
    change receiver < receiver ↔ _
    omega

/-- Two consecutive funded payments between distinct accounts have the same
    balance effect as their sum, with the second nonce advanced by one. -/
theorem settlement_composition (sender receiver first second nonce : Nat)
    (budget : first + second ≤ sender) :
    let after := settleValue sender receiver first nonce nonce
    settleValue after.1 after.2 second (nonce + 1) (nonce + 1) =
      settleValue sender receiver (first + second) nonce nonce := by
  have h₁ : first ≤ sender := by omega
  have h₂ : second ≤ sender - first := by omega
  simp [settleValue, h₁, h₂, budget, Nat.sub_sub, Nat.add_assoc]

/-- Spending the reserved amount leaves exactly enough to cover the next
    request iff the admission budget accepts both. -/
theorem settlement_remaining_budget (sender receiver reserved value nonce : Nat)
    (funded : reserved ≤ sender) :
    value ≤ (settleValue sender receiver reserved nonce nonce).1 ↔ reserved + value ≤ sender := by
  rw [settleValue, ite_eq_left ⟨rfl, funded⟩]
  change value ≤ sender - reserved ↔ _
  omega

/-- Value-only self-transfer in the testing pool. The recipient lookup observes
    the same mutable account after the debit and nonce increment. -/
def settleSelf (balance expected value nonce : Nat) : Nat × Nat :=
  if nonce = expected ∧ value ≤ balance then (balance - value + value, expected + 1)
  else (balance, expected)

theorem settleSelf_balance (balance expected value nonce : Nat) :
    (settleSelf balance expected value nonce).1 = balance := by
  unfold settleSelf
  split <;> simp <;> omega

theorem settleSelf_replay (balance expected value : Nat) (funded : value ≤ balance) :
    let after := settleSelf balance expected value expected
    after = (balance, expected + 1) ∧ settleSelf after.1 after.2 value expected = after := by
  simp [settleSelf, funded, Nat.sub_add_cancel funded]

theorem lookupSnapshot_cons_eq {State : Type} (e : SnapshotEntry State)
    (rest : List (SnapshotEntry State)) :
    lookupSnapshot (e :: rest) e.id = some e := by
  simp [lookupSnapshot]

theorem lookupSnapshot_cons_ne {State : Type} (e : SnapshotEntry State)
    (rest : List (SnapshotEntry State)) (sid : Nat) (hne : e.id ≠ sid) :
    lookupSnapshot (e :: rest) sid = lookupSnapshot rest sid := by
  have hbeq : (e.id == sid) = false := beq_false_of_ne hne
  simp [lookupSnapshot, hbeq]

theorem lookupSnapshot_mem {State : Type} {snaps : List (SnapshotEntry State)} {sid : Nat}
    {e : SnapshotEntry State} (h : lookupSnapshot snaps sid = some e) :
    e ∈ snaps ∧ e.id = sid := by
  induction snaps with
  | nil => simp [lookupSnapshot] at h
  | cons head tail ih =>
    unfold lookupSnapshot at h
    simp only [List.find?_cons] at h
    split at h
    · rename_i heq
      injection h with hhead
      subst hhead
      exact ⟨List.Mem.head tail, by simpa using heq⟩
    · have ⟨hmem, hid⟩ := ih h
      exact ⟨List.Mem.tail head hmem, hid⟩

theorem lookupSnapshot_none_of_forall {State : Type} (snaps : List (SnapshotEntry State))
    (sid : Nat) (h : ∀ e ∈ snaps, e.id ≠ sid) :
    lookupSnapshot snaps sid = none := by
  induction snaps with
  | nil => rfl
  | cons head tail ih =>
    have hne : head.id ≠ sid := h head (List.Mem.head tail)
    rw [lookupSnapshot_cons_ne head tail sid hne]
    exact ih (fun e hm => h e (List.Mem.tail head hm))

theorem takeSnapshot_wellFormed {State : Type} (m : SnapshotMachine State)
    (hwf : WellFormed m) :
    WellFormed (takeSnapshot m).2 := by
  rcases hwf with ⟨hlt, huniq⟩
  unfold takeSnapshot
  constructor
  · intro e hmem
    dsimp only at hmem ⊢
    cases hmem with
    | head => dsimp only; omega
    | tail _ hm =>
      have := hlt e hm
      omega
  · intro e₁ h₁ e₂ h₂ hid
    dsimp only at h₁ h₂
    cases h₁ with
    | head =>
      cases h₂ with
      | head => rfl
      | tail _ hm₂ =>
        have := hlt e₂ hm₂
        dsimp only at hid
        omega
    | tail _ hm₁ =>
      cases h₂ with
      | head =>
        have := hlt e₁ hm₁
        dsimp only at hid
        omega
      | tail _ hm₂ =>
        exact huniq e₁ hm₁ e₂ hm₂ hid

theorem revertSnapshot_wellFormed {State : Type} (m : SnapshotMachine State) (sid : Nat)
    (hwf : WellFormed m) :
    WellFormed (revertSnapshot m sid).2 := by
  rcases hwf with ⟨hlt, huniq⟩
  unfold revertSnapshot
  cases h : lookupSnapshot m.snapshots sid with
  | none => exact ⟨hlt, huniq⟩
  | some snap =>
    dsimp only
    constructor
    · intro e hmem
      rw [List.mem_filter] at hmem
      exact hlt e hmem.1
    · intro e₁ h₁ e₂ h₂ hid
      rw [List.mem_filter] at h₁ h₂
      exact huniq e₁ h₁.1 e₂ h₂.1 hid

/-- Snapshot IDs are strictly monotonic across consecutive calls. -/
theorem takeSnapshot_id_monotonic {State : Type} (m : SnapshotMachine State) (f : State → State) :
    let (sid1, m1) := takeSnapshot m
    let m2 := mutateState m1 f
    let (sid2, _) := takeSnapshot m2
    sid1 < sid2 := by
  simp [takeSnapshot, mutateState]

/-- Theorem 1 (Exact Snapshot/Revert Roundtrip):
    Taking a snapshot of state `m.current`, applying ANY arbitrary state transition `f`,
    and reverting that snapshot returns `true` and restores `m.current` identically. -/
theorem snapshot_revert_exact_roundtrip {State : Type}
    (m : SnapshotMachine State) (f : State → State) :
    let (sid, m1) := takeSnapshot m
    let m2 := mutateState m1 f
    let (ok, m3) := revertSnapshot m2 sid
    ok = true ∧ m3.current = m.current := by
  simp [takeSnapshot, mutateState, revertSnapshot, lookupSnapshot]

/-- Theorem 2 (Self & Newer Snapshot Invalidation):
    After reverting `sid`, EVERY snapshot with `sid' ≥ sid` (including `sid` itself and
    any snapshot taken after `sid`) is purged and cannot be reverted again. -/
theorem revert_invalidates_self_and_newer {State : Type}
    (m : SnapshotMachine State) (sid sid' : Nat) (hge : sid ≤ sid')
    (hok : (revertSnapshot m sid).1 = true) :
    lookupSnapshot (revertSnapshot m sid).2.snapshots sid' = none ∧
    (revertSnapshot (revertSnapshot m sid).2 sid').1 = false := by
  unfold revertSnapshot at hok ⊢
  cases h : lookupSnapshot m.snapshots sid with
  | none =>
    rw [h] at hok
    contradiction
  | some snap =>
    dsimp only
    have hnone : lookupSnapshot (m.snapshots.filter (fun e => decide (e.id < sid))) sid' = none := by
      apply lookupSnapshot_none_of_forall
      intro e hmem
      rw [List.mem_filter] at hmem
      have hlt : e.id < sid := of_decide_eq_true hmem.2
      omega
    exact ⟨hnone, by simp [hnone]⟩

/-- Theorem 3 (Nested Stack Discipline — Older Snapshots Preserved):
    Given a well-formed machine:
    1. Take outer snapshot `sid1` at state `s0`.
    2. Mutate via `f1`, take inner snapshot `sid2` at state `f1 s0`.
    3. Mutate via `f2`, revert inner `sid2` -> restores `f1 s0`, invalidates `sid2`,
       and KEEPS outer `sid1` intact.
    4. Mutate via `f3`, revert outer `sid1` -> succeeds and restores original `s0`! -/
theorem nested_snapshot_stack_discipline {State : Type}
    (m : SnapshotMachine State) (hwf : WellFormed m)
    (f1 f2 f3 : State → State) :
    let (sid1, m1) := takeSnapshot m
    let m1' := mutateState m1 f1
    let (sid2, m2) := takeSnapshot m1'
    let m2' := mutateState m2 f2
    let (ok2, m3) := revertSnapshot m2' sid2
    let m3' := mutateState m3 f3
    let (ok1, m4) := revertSnapshot m3' sid1
    ok2 = true ∧
    m3.current = f1 m.current ∧
    lookupSnapshot m3.snapshots sid2 = none ∧
    ok1 = true ∧
    m4.current = m.current := by
  dsimp only [takeSnapshot, mutateState, revertSnapshot]
  have hlookup2 :
      lookupSnapshot
        ({ id := m.nextSnapshotId + 1, state := f1 m.current } ::
         { id := m.nextSnapshotId, state := m.current } :: m.snapshots)
        (m.nextSnapshotId + 1)
      = some { id := m.nextSnapshotId + 1, state := f1 m.current } := by
    simp [lookupSnapshot]
  rw [hlookup2]
  dsimp only
  have hfilt :
      List.filter (fun e : SnapshotEntry State => decide (e.id < m.nextSnapshotId + 1))
        ({ id := m.nextSnapshotId + 1, state := f1 m.current } ::
         { id := m.nextSnapshotId, state := m.current } :: m.snapshots)
      = { id := m.nextSnapshotId, state := m.current } ::
        List.filter (fun e : SnapshotEntry State => decide (e.id < m.nextSnapshotId + 1)) m.snapshots := by
    simp
  rw [hfilt]
  have hlookup2_after :
      lookupSnapshot
        ({ id := m.nextSnapshotId, state := m.current } ::
         List.filter (fun e : SnapshotEntry State => decide (e.id < m.nextSnapshotId + 1)) m.snapshots)
        (m.nextSnapshotId + 1) = none := by
    apply lookupSnapshot_none_of_forall
    intro e hmem
    cases hmem with
    | head => dsimp only; omega
    | tail _ hm =>
      have hm' : e ∈ List.filter (fun e : SnapshotEntry State => decide (e.id < m.nextSnapshotId + 1)) m.snapshots := hm
      rw [List.mem_filter] at hm'
      have := hwf.1 e hm'.1
      omega
  have hlookup1 :
      lookupSnapshot
        ({ id := m.nextSnapshotId, state := m.current } ::
         List.filter (fun e : SnapshotEntry State => decide (e.id < m.nextSnapshotId + 1)) m.snapshots)
        m.nextSnapshotId
      = some { id := m.nextSnapshotId, state := m.current } := by
    simp [lookupSnapshot]
  rw [hlookup1]
  exact ⟨rfl, rfl, hlookup2_after, rfl, rfl⟩

/-- Theorem 4 (Unknown Revert Is a Pure No-Op):
    Reverting an unknown snapshot ID returns `false` and leaves the entire machine unchanged. -/
theorem revert_unknown_is_noop {State : Type}
    (m : SnapshotMachine State) (sid : Nat)
    (habsent : lookupSnapshot m.snapshots sid = none) :
    revertSnapshot m sid = (false, m) := by
  simp [revertSnapshot, habsent]

/-- Outcome of an Effect action executed inside `withSnapshot`. -/
inductive EffectOutcome (A E : Type) where
  | succeeded (value : A)
  | failed (err : E)
  | interrupted
  deriving DecidableEq, Repr

/-- Model of `withSnapshot(effect)` (`Effect.acquireUseRelease` over `zevm_snapshot`/`zevm_revert`). -/
def runWithSnapshot {State A E : Type}
    (m : SnapshotMachine State)
    (body : State → State × EffectOutcome A E) :
    EffectOutcome A E × SnapshotMachine State :=
  let (sid, mSnap) := takeSnapshot m
  let (sAfter, outcome) := body mSnap.current
  let mAfter := { mSnap with current := sAfter }
  let (_, mReverted) := revertSnapshot mAfter sid
  (outcome, mReverted)

/-- Theorem 5 (`withSnapshot` Resource Safety):
    In this model the body can only change the current state, so the fresh snapshot
    remains available for rollback on success, typed failure and interruption. -/
theorem withSnapshot_restores_state {State A E : Type}
    (m : SnapshotMachine State)
    (body : State → State × EffectOutcome A E) :
    (runWithSnapshot m body).2.current = m.current ∧
    (runWithSnapshot m body).1 = (body m.current).2 := by
  unfold runWithSnapshot
  simp [takeSnapshot, revertSnapshot, lookupSnapshot]

/-- A rollback can fail independently of the body. Here E includes transport
    errors. This models the visible exit, without assuming state restoration
    when a snapshot has been invalidated or transport fails. -/
def snapshotRelease {A E : Type} (body : EffectOutcome A E) (failure : Option E) :
    EffectOutcome A E :=
  match body with
  | .succeeded a => match failure with
    | none => .succeeded a
    | some e => .failed e
  | .failed e => .failed e
  | .interrupted => .interrupted

/-- For nested scopes in release order (inner first), a failed or interrupted
    body keeps its exit. After success only the first rollback failure is visible. -/
theorem snapshotRelease_nested {A E : Type} (body : EffectOutcome A E)
    (failures : List (Option E)) :
    failures.foldl snapshotRelease body = snapshotRelease body (failures.findSome? id) := by
  induction failures generalizing body with
  | nil => cases body <;> rfl
  | cons head tail ih =>
    rw [List.foldl_cons, ih]
    cases head <;> cases body <;> rfl

/-- With no rollback errors, any nesting depth preserves the original exit. -/
theorem snapshotRelease_clean {A E : Type} (body : EffectOutcome A E) (n : Nat) :
    (List.replicate n none).foldl snapshotRelease body = body := by
  induction n with
  | zero => rfl
  | succ n ih =>
    have clean : snapshotRelease body none = body := by cases body <;> rfl
    rw [List.replicate_succ, List.foldl_cons, clean, ih]

/-! ## 2. EIP-1559 `effectiveGasPrice` Bounds (`src/replay/op-stack.vibe`) -/

/-- Exact arithmetic model of `effectiveGasPrice` from `src/replay/op-stack.vibe` (lines 208-221).
    Uses `Nat` representing non-negative Wei values (`bigint >= 0n`). -/
def effectiveGasPrice
    (baseFee : Nat)
    (gasPrice : Option Nat)
    (maxFeePerGas : Option Nat)
    (maxPriorityFeePerGas : Option Nat) : Nat :=
  match maxFeePerGas with
  | some maxFee =>
    let tip := maxPriorityFeePerGas.getD 0
    let cap := if maxFee ≥ baseFee then maxFee - baseFee else 0
    let priority := if tip < cap then tip else cap
    baseFee + priority
  | none =>
    gasPrice.getD baseFee

/-- Theorem 6 (EIP-1559 Upper Bound):
    For any EIP-1559 transaction satisfying EIP-1559 validity (`baseFee ≤ maxFeePerGas`),
    `effectiveGasPrice ≤ maxFeePerGas`. -/
theorem effectiveGasPrice_le_maxFeePerGas
    (baseFee : Nat) (gasPrice : Option Nat)
    (maxFee : Nat) (maxPriorityFee : Option Nat)
    (hvalid : baseFee ≤ maxFee) :
    effectiveGasPrice baseFee gasPrice (some maxFee) maxPriorityFee ≤ maxFee := by
  unfold effectiveGasPrice
  dsimp only
  split <;> split <;> omega

/-- Theorem 7 (EIP-1559 Base-Fee Floor):
    An EIP-1559 transaction always pays at least `baseFee`. -/
theorem effectiveGasPrice_ge_baseFee
    (baseFee : Nat) (gasPrice : Option Nat)
    (maxFee : Nat) (maxPriorityFee : Option Nat) :
    baseFee ≤ effectiveGasPrice baseFee gasPrice (some maxFee) maxPriorityFee := by
  unfold effectiveGasPrice
  dsimp only
  omega

/-- Theorem 8 (Priority Tip Cap):
    `effectiveGasPrice` never exceeds `baseFee + maxPriorityFeePerGas`. -/
theorem effectiveGasPrice_le_baseFee_plus_tip
    (baseFee : Nat) (gasPrice : Option Nat)
    (maxFee maxTip : Nat) :
    effectiveGasPrice baseFee gasPrice (some maxFee) (some maxTip) ≤ baseFee + maxTip := by
  unfold effectiveGasPrice
  dsimp only [Option.getD]
  split <;> split <;> omega

/-- Theorem 9 (Exact EIP-1559 Yellow Paper Formula Equivalence):
    Under `baseFee ≤ maxFee`, our `cap`/`priority` computation equals `min maxFee (baseFee + maxTip)`. -/
theorem effectiveGasPrice_eq_min
    (baseFee : Nat) (gasPrice : Option Nat)
    (maxFee maxTip : Nat) (hvalid : baseFee ≤ maxFee) :
    effectiveGasPrice baseFee gasPrice (some maxFee) (some maxTip) =
      min maxFee (baseFee + maxTip) := by
  unfold effectiveGasPrice
  dsimp only [Option.getD]
  split <;> split <;> omega

/-- Theorem 10 (Monotonicity in `maxFeePerGas` and `maxPriorityFeePerGas`):
    Raising `maxFeePerGas` or `maxPriorityFeePerGas` never lowers `effectiveGasPrice`. -/
theorem effectiveGasPrice_monotone
    (baseFee : Nat) (gasPrice : Option Nat)
    (maxFee₁ maxFee₂ maxTip₁ maxTip₂ : Nat)
    (hfee : maxFee₁ ≤ maxFee₂) (htip : maxTip₁ ≤ maxTip₂) :
    effectiveGasPrice baseFee gasPrice (some maxFee₁) (some maxTip₁) ≤
      effectiveGasPrice baseFee gasPrice (some maxFee₂) (some maxTip₂) := by
  unfold effectiveGasPrice
  dsimp only [Option.getD]
  split <;> split <;> split <;> split <;> omega

/-- Theorem 11 (Legacy Fallback Exactness):
    Without `maxFeePerGas`, `effectiveGasPrice` returns `gasPrice` if set, else `baseFee`. -/
theorem effectiveGasPrice_legacy_some (baseFee gp : Nat) (maxTip : Option Nat) :
    effectiveGasPrice baseFee (some gp) none maxTip = gp := by
  rfl

theorem effectiveGasPrice_legacy_none (baseFee : Nat) (maxTip : Option Nat) :
    effectiveGasPrice baseFee none none maxTip = baseFee := by
  rfl

/-! ## 3. Transaction `intrinsicGas` Lower Bounds (`src/replay/op-stack.vibe`) -/

/-- Exact arithmetic model of `intrinsicGas` from `src/replay/op-stack.vibe` (lines 235-258). -/
def intrinsicGas
    (input : List UInt8) (isCreate isShanghai : Bool)
    (accessListAddresses accessListSlots authorizationCount : Nat) : Nat :=
  let base := if isCreate then 53000 else 21000
  let zeroBytes := (input.filter (fun b => b == 0)).length
  let nonZeroBytes := (input.filter (fun b => b != 0)).length
  let calldataGas := zeroBytes * 4 + nonZeroBytes * 16
  let initcodeGas :=
    if isCreate && isShanghai then ((input.length + 31) / 32) * 2 else 0
  let accessGas := accessListAddresses * 2400 + accessListSlots * 1900
  let authGas := authorizationCount * 25000
  base + calldataGas + initcodeGas + accessGas + authGas

/-- Every transaction requires at least 21,000 intrinsic gas. -/
theorem intrinsicGas_ge_21000
    (input : List UInt8) (isCreate isShanghai : Bool)
    (addrs slots auths : Nat) :
    21000 ≤ intrinsicGas input isCreate isShanghai addrs slots auths := by
  unfold intrinsicGas
  cases isCreate <;> simp <;> omega

/-- Every contract creation transaction requires at least 53,000 intrinsic gas. -/
theorem intrinsicGas_create_ge_53000
    (input : List UInt8) (isShanghai : Bool)
    (addrs slots auths : Nat) :
    53000 ≤ intrinsicGas input true isShanghai addrs slots auths := by
  unfold intrinsicGas
  simp
  omega

/- Static ABI layout model (src/services/codec.vibe).
   Hex syntax and runtime effects are checked separately in the consumer suite. -/

/-- A legal byte width always occupies a whole number of hex digits within one word. -/
theorem abi_uint_digits (bits : Nat) (h : 0 < bits) (lim : bits ≤ 256) (step : bits % 8 = 0) :
    2 ≤ bits / 4 ∧ bits / 4 ≤ 64 ∧ bits / 4 * 4 = bits := by
  omega

/-- Each non-indexed input can read a complete word after checking the event data length. -/
theorem abi_event_slice (fields indexed chars i : Nat)
    (len : chars = (fields - indexed) * 64) (valid : i < fields - indexed) :
    i * 64 + 64 ≤ chars := by
  omega

/-- Topic zero is reserved. Each indexed input has exactly one subsequent topic. -/
theorem abi_event_topics (topics indexed i : Nat) (len : topics = indexed + 1) :
    i < indexed ↔ 0 < i + 1 ∧ i + 1 < topics := by
  omega

/-- One cache key. Invalidation advances the generation and drops the entry.
    A concurrent miss can only fill an empty slot in its starting generation. -/
def fillCache (started current : Nat) (entry : Option Nat) (result : Nat) : Option Nat :=
  if started = current ∧ entry = none then some result else entry

theorem stale_fill_ignored (started current result : Nat) (entry : Option Nat)
    (cleared : started < current) : fillCache started current entry result = entry := by
  simp [fillCache, Nat.ne_of_lt cleared]

theorem concurrent_fill_preserved (start current earlier later : Nat) :
    fillCache start current (some earlier) later = some earlier := by
  simp [fillCache]

theorem fresh_miss_cached (current result : Nat) :
    fillCache current current none result = some result := by
  simp [fillCache]

/-- Next height after a series of RPC replies, where false denotes a missing block. -/
def nextHeight (height : Nat) : List Bool → Nat
  | [] => height
  | false :: rest => nextHeight height rest
  | true :: rest => nextHeight (height + 1) rest

theorem cursor_follows_deliveries (height : Nat) (replies : List Bool) :
    nextHeight height replies = height + replies.count true := by
  induction replies generalizing height with
  | nil => simp [nextHeight]
  | cons available rest ih =>
    cases available <;> simp [nextHeight, ih] <;> omega

/-- Resuming from a saved cursor gives the same height as processing both batches together. -/
theorem nextHeight_append (height : Nat) (first second : List Bool) :
    nextHeight height (first ++ second) = nextHeight (nextHeight height first) second := by
  simp only [cursor_follows_deliveries, List.count_append, Nat.add_assoc]

theorem missing_final_height_stays_pending (height misses : Nat) :
    nextHeight height (List.replicate misses false) = height := by
  induction misses with
  | zero => rfl
  | succ n ih => simpa [List.replicate_succ, nextHeight] using ih

end TevmEffectFormal
