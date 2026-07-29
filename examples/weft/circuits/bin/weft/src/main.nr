// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

use interfold_lib::configs::default::threshold::{
    L, N, PLAINTEXT_MODULUS, Q_MOD_T_CENTERED, USER_DATA_ENCRYPTION_BIT_CT, USER_DATA_ENCRYPTION_BIT_K,
};
use interfold_lib::math::{
    commitments::{
        compute_ciphertext_commitment, compute_single_polynomial_commitment,
        DS_USER_DATA_ENCRYPTION_COMMITMENT,
    },
    polynomial::Polynomial,
};
use weft_lib::gradient_bounds::check_gradient_bounds;

/// Bit widths for the witnessed gradient and quotient range checks.
///
/// Sized against the largest round the preset admits, not against a particular round:
/// `max_grad_int < t/2` always holds (the overflow invariant), and the quotient is
/// bounded by roughly `|q_mod_t| * max_grad_int / t < t/2`. Both therefore fit the bit
/// width already used for `k1` itself.
global GRADIENT_BIT: u32 = USER_DATA_ENCRYPTION_BIT_K;
global QUOTIENT_BIT: u32 = USER_DATA_ENCRYPTION_BIT_K;

/// WEFT input validity.
///
/// Proves that the ciphertext a hospital publishes encrypts gradients inside the
/// round's clamp. Pairs with `user_data_encryption`, which proves the ciphertext is a
/// well-formed encryption of `k1` in the first place; the two are bound together in the
/// fold circuit by the commitments returned here.
///
/// Without this, `publishInput` can only check that a payload is non-empty. A
/// participant could encrypt an arbitrarily large gradient -- honestly, provably
/// encrypted -- and drag the aggregate wherever it liked, and no on-chain check could
/// see it, because the payload is a ciphertext.
///
/// # Public inputs
/// * `max_grad_int` -- `round(G * S)` for this round, from `FLAggregator`'s stored config.
/// * `quotient_bound` -- `ceil((|q_mod_t| * max_grad_int + t/2) / t)`, derived from it.
///
/// # Returns
/// `(ct_commitment, k1_commitment)`, linking this proof to the encryption proof.
fn main(
    ct0is: [Polynomial<N>; L],
    ct1is: [Polynomial<N>; L],
    k1: Polynomial<N>,
    gradients: Polynomial<N>,
    quotients: Polynomial<N>,
    max_grad_int: pub Field,
    quotient_bound: pub Field,
) -> pub (Field, Field) {
    check_gradient_bounds::<N, GRADIENT_BIT, QUOTIENT_BIT>(
        k1,
        gradients,
        quotients,
        Q_MOD_T_CENTERED,
        PLAINTEXT_MODULUS,
        max_grad_int,
        quotient_bound,
    );

    // These must match what `user_data_encryption` commits to, or the fold circuit
    // rejects: that is what stops a prover bounding one plaintext while encrypting
    // another.
    let ct_commitment =
        compute_ciphertext_commitment::<N, L, USER_DATA_ENCRYPTION_BIT_CT>(ct0is, ct1is);
    let k1_commitment = compute_single_polynomial_commitment::<N, USER_DATA_ENCRYPTION_BIT_K>(
        k1,
        DS_USER_DATA_ENCRYPTION_COMMITMENT,
    );

    (ct_commitment, k1_commitment)
}
