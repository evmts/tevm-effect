; Numeric guards in decodeErrorStringRevert after matching the selector.
; wordAt stops as soon as its running prefix exceeds the limit.
(set-logic QF_LIA)
(declare-const size Int)
(declare-const offset Int)
(declare-const length Int)
(declare-const prefix Int)
(declare-const byte Int)
(assert (and (<= 0 size 4294967296) (>= offset 0) (>= length 0)
             (<= 0 prefix size) (<= 0 byte 255)))
(define-fun start () Int (+ 4 offset 32))
(define-fun accept () Bool
  (and (>= size 68) (<= offset (- size 36)) (<= length (- size start))))
(define-fun fits () Bool (and (>= size 68) (<= (+ start length) size)))
; Show a nonempty payload can land exactly at the end of the view.
(push)
(assert (and accept (> length 0) (= size (+ start length))))
(check-sat)
(pop)
(assert (or (distinct accept fits)
            (and accept (> start size))
            (>= (+ (* prefix 256) byte) 9007199254740992)))
(check-sat)
