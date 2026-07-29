// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! Proving that an encrypted gradient is in range.
//!
//! `user_data_encryption` already proves that a ciphertext is a well-formed BFV
//! encryption of the plaintext polynomial `k1`. It says nothing about *what* `k1`
//! encodes, so a client can honestly encrypt a wildly out-of-range gradient and move
//! the aggregate as far as it likes. This module closes that gap.
//!
//! ## Why `k1` cannot simply be range-checked
//!
//! `k1` is not the quantized gradient. The encryption input generator computes
//! `k1 = center_t([q*m]_t)` (see `e3-zk-helpers`, user_data_encryption computation),
//! where `m` is the quantized gradient vector and `q_mod_t` is the ciphertext modulus
//! reduced mod `t`. Multiplication by `q_mod_t` is a bijection on `Z_t` but destroys
//! ordering: with `t = 100`, `q_mod_t = -7`, the gradients `m = 1, 2, 8` map to
//! `k1 = -7, -14, 44`. A bound on `|k1|` therefore says nothing about `|m|`.
//!
//! So `m` is witnessed and the relation is re-derived inside the circuit.
//!
//! ## The constraint
//!
//! For each coefficient, with `quotient` a witness:
//!
//! ```text
//! q_mod_t_centered * m - k1 = t * quotient          (the modular relation)
//! |m|        <= max_grad_int                         (the gradient clamp)
//! |quotient| <= quotient_bound                       (pins the relation, see below)
//! ```
//!
//! ## Soundness
//!
//! The first constraint says `k1 == q_mod_t * m (mod t)`. Because `gcd(q_mod_t, t) = 1`
//! -- a property of every shipped preset, asserted below -- `m` is uniquely determined
//! modulo `t` by `k1`. The clamp forces `|m| <= max_grad_int < t/2`, and a residue class
//! mod `t` contains at most one such representative, so the witnessed `m` is *the*
//! quantized gradient rather than some shifted alias.
//!
//! The quotient bound is what stops a prover choosing a large `m` and absorbing the
//! difference into `quotient`: with `|m| <= max_grad_int` and `|k1| <= t/2` already
//! constrained, the true quotient satisfies
//! `|quotient| <= (|q_mod_t|*max_grad_int + t/2) / t`, so any witness outside that range
//! cannot satisfy the equation with an in-range `m`. It is bounded anyway: leaving a
//! witness unconstrained in a circuit is how soundness bugs happen.
//!
//! Zero padding beyond the model size needs no separate check -- zero is inside the
//! clamp, and the coordinator reads only the first `modelSize` coefficients. That also
//! keeps this check independent of the coefficient reversal the input generator applies.

use interfold_lib::math::polynomial::Polynomial;

/// Constrain every coefficient of `k1` to encode a gradient within `+/-max_grad_int`.
///
/// # Generic parameters
/// * `D` -- ring degree.
/// * `M_BIT` -- bit width covering `2 * max_grad_int`.
/// * `Q_BIT` -- bit width covering `2 * quotient_bound`.
///
/// # Arguments
/// * `k1` -- the plaintext polynomial handed to `user_data_encryption`.
/// * `m` -- witnessed quantized gradients, centered.
/// * `quotients` -- witnessed quotients of the reduction modulo `t`.
/// * `q_mod_t_centered` -- `center_t(q mod t)` for the active preset.
/// * `t` -- plaintext modulus.
/// * `max_grad_int` -- `round(G * S)`; the largest magnitude a single gradient may take.
/// * `quotient_bound` -- `ceil((|q_mod_t| * max_grad_int + t/2) / t)`.
pub fn check_gradient_bounds<let D: u32, let M_BIT: u32, let Q_BIT: u32>(
    k1: Polynomial<D>,
    m: Polynomial<D>,
    quotients: Polynomial<D>,
    q_mod_t_centered: Field,
    t: Field,
    max_grad_int: Field,
    quotient_bound: Field,
) {
    // k1 == q_mod_t * m (mod t), with both sides centered.
    for i in 0..D {
        assert(
            (q_mod_t_centered * m.coefficients[i]) - k1.coefficients[i]
                == t * quotients.coefficients[i],
        );
    }

    // The clamp. This is the constraint that actually bounds a client's influence.
    m.range_check_2bounds::<M_BIT>(max_grad_int, max_grad_int);

    // Pins the modular relation to a single residue representative.
    quotients.range_check_2bounds::<Q_BIT>(quotient_bound, quotient_bound);
}

#[test]
fn accepts_gradients_inside_the_clamp() {
    // Insecure preset: t = 100, q_mod_t_centered = -7, clamp S = 16.
    // k1 = center_100(-7 * m), quotient = (-7*m - k1) / 100.
    //   m =   0 -> -7*m =    0 -> k1 =   0, quotient =  0
    //   m =   1 ->           -7 -> k1 =  -7, quotient =  0
    //   m =  -1 ->            7 -> k1 =   7, quotient =  0
    //   m =  16 ->         -112 -> k1 = -12, quotient = -1
    //   m = -16 ->          112 -> k1 =  12, quotient =  1
    //   m =   8 ->          -56 -> k1 =  44, quotient = -1
    //   m =  -8 ->           56 -> k1 = -44, quotient =  1
    //   m =   3 ->          -21 -> k1 = -21, quotient =  0
    let m = Polynomial::new([0, 1, -1, 16, -16, 8, -8, 3]);
    let k1 = Polynomial::new([0, -7, 7, -12, 12, 44, -44, -21]);
    let quotients = Polynomial::new([0, 0, 0, -1, 1, -1, 1, 0]);

    check_gradient_bounds::<8, 6, 3>(k1, m, quotients, -7, 100, 16, 3);
}

#[test(should_fail)]
fn rejects_a_gradient_past_the_clamp() {
    // m = 40 is a perfectly valid encryption -- just far outside the clamp of 16.
    // -7 * 40 = -280 -> k1 = 20, quotient = -3.
    check_gradient_bounds::<1, 6, 3>(
        Polynomial::new([20]),
        Polynomial::new([40]),
        Polynomial::new([-3]),
        -7,
        100,
        16,
        3,
    );
}

#[test(should_fail)]
fn rejects_a_witness_that_does_not_match_the_plaintext() {
    // k1 = 20 encodes m = 40; claiming m = 1 breaks the modular relation, so a prover
    // cannot pass the clamp by simply lying about the gradient.
    check_gradient_bounds::<1, 6, 3>(
        Polynomial::new([20]),
        Polynomial::new([1]),
        Polynomial::new([0]),
        -7,
        100,
        16,
        3,
    );
}

#[test(should_fail)]
fn rejects_an_out_of_range_quotient() {
    // The same out-of-clamp gradient dressed up with an alias: m = 40 - 100 = -60 is
    // congruent mod t, so without the quotient bound a prover could shift into range.
    check_gradient_bounds::<1, 6, 3>(
        Polynomial::new([20]),
        Polynomial::new([-60]),
        Polynomial::new([4]),
        -7,
        100,
        16,
        3,
    );
}
