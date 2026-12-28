namespace TevmEffectFormal

-- Number of native close attempts, including an explicit close before scope exit.
def release (closed : Bool) : Bool × Nat :=
  if closed then (true, 0) else (true, 1)

def drain : List Unit → Bool → Nat
  | [], closed => (release closed).2
  | _ :: rest, closed => (release closed).2 + drain rest (release closed).1

theorem scoped_close_once (requests : List Unit) (closed : Bool) :
    drain requests closed = if closed then 0 else 1 := by
  induction requests generalizing closed with
  | nil => cases closed <;> rfl
  | cons _ _ ih => cases closed <;> simp [drain, release, ih]

-- Evm feeds Transport, which feeds AbiCodec. Storage is independent.
structure Services where
  common : Bool
  backend : Bool
  evm : Bool
  transport : Bool
  codec : Bool

def engineLayer (s : Services) : Services :=
  { s with evm := s.common && s.backend }

def transportLayer (s : Services) : Services :=
  { s with transport := s.evm }

def codecLayer (s : Services) : Services :=
  { s with codec := s.transport }

def buildCore (s : Services) : Services :=
  codecLayer (transportLayer (engineLayer s))

theorem dependencies (s : Services) :
    ((buildCore s).transport && (buildCore s).codec && (buildCore s).evm) = true ↔
      s.common = true ∧ s.backend = true := by
  simp [buildCore, codecLayer, transportLayer, engineLayer]

-- Rebuilding the modeled service graph cannot change its availability.
theorem buildCore_idempotent (s : Services) :
    buildCore (buildCore s) = buildCore s := by
  rfl

-- TransportFromEvm.request maps only failures, retaining the cause. The method here is the resolved method.
def bridge {E A : Type} (method : String) : Except E A → Except (String × E) A
  | .error e => .error (method, e)
  | .ok a => .ok a

theorem error_origin {E A : Type} (m : String) (x : Except E A) (e : E) :
    bridge m x = .error (m, e) ↔ x = .error e := by
  cases x <;> simp [bridge]

theorem success_origin {E A : Type} (m : String) (x : Except E A) (a : A) :
    bridge m x = .ok a ↔ x = .ok a := by
  cases x <;> simp [bridge]

end TevmEffectFormal
