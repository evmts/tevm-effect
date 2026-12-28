namespace TevmEffectFormal

-- Model wordAt in src/replay/call-frames.vibe. The loop visits 32 bytes,
-- but the equivalence with decoding first and checking once holds at any width.
def bigEndian : List (Fin 256) → Nat → Nat
  | [], acc => acc
  | b :: rest, acc => bigEndian rest (acc * 256 + b.val)

def checkedWord (limit : Nat) : List (Fin 256) → Nat → Option Nat
  | [], acc => some acc
  | b :: rest, acc =>
    let next := acc * 256 + b.val
    if next > limit then none else checkedWord limit rest next

theorem big_endian_extends (xs : List (Fin 256)) (acc : Nat) :
    acc ≤ bigEndian xs acc := by
  induction xs generalizing acc with
  | nil => exact Nat.le_refl _
  | cons b rest ih =>
    rw [bigEndian]
    exact Nat.le_trans (by omega) (ih (acc * 256 + b.val))

theorem checked_word_exact (xs : List (Fin 256)) (acc limit : Nat) (h : acc ≤ limit) :
    checkedWord limit xs acc =
      if bigEndian xs acc ≤ limit then some (bigEndian xs acc) else none := by
  induction xs generalizing acc with
  | nil => simp [checkedWord, bigEndian, h]
  | cons b rest ih =>
    rw [checkedWord, bigEndian]
    by_cases over : acc * 256 + b.val > limit
    · have large := big_endian_extends rest (acc * 256 + b.val)
      simp [over, show ¬ bigEndian rest (acc * 256 + b.val) ≤ limit by omega]
    · simp [over, ih _ (Nat.le_of_not_gt over)]

-- A JavaScript view of at most 2^32 bytes yields exact integer steps even
-- for the first rejected byte. No earlier prefix exceeded the view length.
theorem word_step_exact_range (acc n : Nat) (b : Fin 256)
    (ha : acc ≤ n) (hn : n ≤ 2^32) : acc * 256 + b.val < 2^53 := by
  have := b.isLt
  omega

-- After matching the four selector bytes, the offset is relative to byte 4.
-- The length word occupies [4 + offset, 36 + offset). No padding is required.
def acceptsRevertRange (size offset length : Nat) : Prop :=
  size ≥ 68 ∧ offset ≤ size - 36 ∧ length ≤ size - (4 + offset + 32)

theorem revert_range_exact (n off len : Nat) :
    acceptsRevertRange n off len ↔ n ≥ 68 ∧ 4 + off + 32 + len ≤ n := by
  unfold acceptsRevertRange
  omega

theorem revert_minimum_size (n off len : Nat) :
    acceptsRevertRange n off len ↔ max 68 (36 + off + len) ≤ n := by
  rw [revert_range_exact]
  omega

theorem revert_truncation (off len : Nat) :
    ¬ acceptsRevertRange (max 68 (36 + off + len) - 1) off len := by
  rw [revert_range_exact]
  omega

end TevmEffectFormal
