// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! Fixed-point gradient encoding shared by the WEFT client, coordinator and program.
//!
//! BFV works over `Z_t`. Gradients are floats in `[-G, G]`, so a round consists of:
//!
//! 1. clamp to `[-G, G]`,
//! 2. quantize with a fixed-point scale `S`: `v = round(g * S)`,
//! 3. encode negatives in two's complement modulo `t`: `-x` is stored as `t - x`,
//! 4. homomorphically sum the `n` client vectors (this is what the guest does),
//! 5. after threshold decryption, unwrap values above `t/2` back to negatives and
//!    divide by `n * S` — the FedAvg `1/n` scalar is plaintext arithmetic, since BFV
//!    has no fractional plaintext inverse.
//!
//! Step 4 is only unambiguous while the accumulated sum stays inside `(-t/2, t/2)`,
//! which is the invariant enforced by [`validate_overflow_invariant`]. `t` is a
//! property of the active BFV preset (see `e3_fhe_params::BfvParamSet`) and must
//! never be hardcoded — the values differ by two orders of magnitude between the
//! insecure dev preset and the production one.
//!
//! The TypeScript mirror of this module lives in `packages/weft-sdk/src/encoding.ts`;
//! `packages/weft-sdk/tests/parity.test.ts` pins the two to the same vectors.

/// Absolute gradient clamp applied before quantization.
pub const MAX_GRAD_ABS: f64 = 1.0;

/// Error returned when a round's parameters cannot represent the aggregate safely.
#[derive(Debug, PartialEq, Eq)]
pub struct OverflowInvariantViolated {
    pub plaintext_modulus: u64,
    pub num_clients: u64,
    pub max_grad_int: u64,
}

impl std::fmt::Display for OverflowInvariantViolated {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "overflow invariant violated: num_clients ({}) * max_grad_int ({}) = {} >= t/2 ({})",
            self.num_clients,
            self.max_grad_int,
            self.num_clients.saturating_mul(self.max_grad_int),
            self.plaintext_modulus / 2
        )
    }
}

impl std::error::Error for OverflowInvariantViolated {}

/// `n * S * G < t / 2`, expressed in integers as `n * max_grad_int < t / 2`.
///
/// `max_grad_int` is `round(G * S)` — the largest magnitude a single client
/// contribution can take after quantization.
pub fn validate_overflow_invariant(
    plaintext_modulus: u64,
    num_clients: u64,
    max_grad_int: u64,
) -> Result<(), OverflowInvariantViolated> {
    let accumulated = num_clients.saturating_mul(max_grad_int);
    if accumulated < plaintext_modulus / 2 {
        Ok(())
    } else {
        Err(OverflowInvariantViolated {
            plaintext_modulus,
            num_clients,
            max_grad_int,
        })
    }
}

/// Largest power-of-two scale factor that keeps `num_clients` contributions of
/// magnitude up to `MAX_GRAD_ABS` inside `(-t/2, t/2)`.
///
/// Returns `None` when even `S = 1` overflows, which is the case for tiny plaintext
/// moduli and large committees — the caller must then reduce the client count.
pub fn max_scale_factor(plaintext_modulus: u64, num_clients: u64) -> Option<u64> {
    if num_clients == 0 {
        return None;
    }

    // Largest S with n * ceil(S * G) < t/2.
    let budget = (plaintext_modulus / 2).saturating_sub(1) / num_clients;
    let scale = (budget as f64 / MAX_GRAD_ABS).floor() as u64;
    if scale == 0 {
        return None;
    }

    // Round down to a power of two so quantization error is exactly representable.
    let scale = 1u64 << (u64::BITS - 1 - scale.leading_zeros());
    validate_overflow_invariant(plaintext_modulus, num_clients, quantize_bound(scale))
        .ok()
        .map(|_| scale)
}

/// `max_grad_int` for a given scale: the quantization of `MAX_GRAD_ABS`.
pub fn quantize_bound(scale_factor: u64) -> u64 {
    (MAX_GRAD_ABS * scale_factor as f64).round() as u64
}

/// Clamp, quantize and two's-complement-encode a single gradient value.
pub fn encode_gradient(gradient: f64, scale_factor: u64, plaintext_modulus: u64) -> u64 {
    let clamped = gradient.clamp(-MAX_GRAD_ABS, MAX_GRAD_ABS);
    let scaled = (clamped * scale_factor as f64).round() as i64;
    encode_coefficient(scaled, plaintext_modulus)
}

/// Two's complement modulo `t`: `x >= 0 -> x`, `-x -> t - x`.
pub fn encode_coefficient(value: i64, plaintext_modulus: u64) -> u64 {
    if value >= 0 {
        (value as u64) % plaintext_modulus
    } else {
        plaintext_modulus - (value.unsigned_abs() % plaintext_modulus)
    }
}

/// Inverse of [`encode_coefficient`]: values above `t/2` are negative.
pub fn decode_coefficient(coefficient: u64, plaintext_modulus: u64) -> i64 {
    if coefficient > plaintext_modulus / 2 {
        coefficient as i64 - plaintext_modulus as i64
    } else {
        coefficient as i64
    }
}

/// Decode an aggregated coefficient back to a float, applying the FedAvg `1/n` scalar.
pub fn decode_aggregate(
    coefficient: u64,
    num_clients: u64,
    scale_factor: u64,
    plaintext_modulus: u64,
) -> f64 {
    let signed = decode_coefficient(coefficient, plaintext_modulus);
    signed as f64 / (num_clients * scale_factor) as f64
}

/// Encode a whole gradient vector, zero-padding to `slots` (the ring degree).
///
/// v1 is single-ciphertext: a model must fit in one ciphertext, so `gradients.len()`
/// may not exceed `slots`.
pub fn encode_gradients(
    gradients: &[f64],
    slots: usize,
    scale_factor: u64,
    plaintext_modulus: u64,
) -> Vec<u64> {
    assert!(
        gradients.len() <= slots,
        "model has {} parameters but the active preset only provides {} slots; \
         WEFT v1 is single-ciphertext",
        gradients.len(),
        slots
    );

    let mut encoded = vec![0u64; slots];
    for (slot, gradient) in encoded.iter_mut().zip(gradients) {
        *slot = encode_gradient(*gradient, scale_factor, plaintext_modulus);
    }
    encoded
}

#[cfg(test)]
mod tests {
    use super::*;

    const T: u64 = 1_000_000; // SecureThreshold8192

    #[test]
    fn negative_values_round_trip() {
        for value in [-4096i64, -1, 0, 1, 4096] {
            let encoded = encode_coefficient(value, T);
            assert_eq!(decode_coefficient(encoded, T), value);
        }
    }

    #[test]
    fn gradients_are_clamped() {
        let scale = 1024;
        assert_eq!(encode_gradient(5.0, scale, T), scale);
        assert_eq!(
            decode_coefficient(encode_gradient(-5.0, scale, T), T),
            -(scale as i64)
        );
    }

    #[test]
    fn aggregate_decodes_to_the_mean() {
        let scale = 1024;
        let gradients = [0.5, -0.25, 0.125];
        let sum: u64 = gradients
            .iter()
            .map(|g| encode_gradient(*g, scale, T))
            .fold(0, |acc, c| (acc + c) % T);

        let mean = decode_aggregate(sum, gradients.len() as u64, scale, T);
        let expected = gradients.iter().sum::<f64>() / gradients.len() as f64;
        assert!((mean - expected).abs() < 1.0 / scale as f64);
    }

    #[test]
    fn invariant_rejects_oversized_rounds() {
        assert!(validate_overflow_invariant(T, 10, 4096).is_ok());
        assert!(validate_overflow_invariant(T, 200, 4096).is_err());
        // The insecure dev preset (t = 100) leaves almost no headroom.
        assert!(validate_overflow_invariant(100, 3, 16).is_ok());
        assert!(validate_overflow_invariant(100, 3, 32).is_err());
    }

    /// Pins the Rust encoder to the same vectors as the TypeScript one. The other half
    /// of this test is `packages/weft-sdk/tests/parity.test.ts`; a divergence between
    /// them would corrupt a round without surfacing an error anywhere.
    #[test]
    fn matches_shared_fixtures() {
        let fixtures = include_str!("../../packages/weft-sdk/tests/fixtures/encoding-vectors.json");

        let plaintext_modulus: u64 = json_number(fixtures, "\"plaintextModulus\": ");
        let scale_factor: u64 = json_number(fixtures, "\"scaleFactor\": ");

        for case in fixtures.split("{ \"gradient\": ").skip(1) {
            let gradient: f64 = case
                .split(',')
                .next()
                .and_then(|v| v.trim().parse().ok())
                .expect("fixture gradient");
            let expected: u64 = json_number(case, "\"encoded\": ");

            assert_eq!(
                encode_gradient(gradient, scale_factor, plaintext_modulus),
                expected,
                "gradient {gradient} must encode to {expected}"
            );
        }

        for case in fixtures.split("{ \"plaintextModulus\": ").skip(1) {
            let t: u64 = case
                .split(',')
                .next()
                .and_then(|v| v.trim().parse().ok())
                .expect("fixture modulus");
            let num_clients: u64 = json_number(case, "\"numClients\": ");
            let expected: u64 = json_number(case, "\"maxScaleFactor\": ");

            assert_eq!(
                max_scale_factor(t, num_clients),
                Some(expected),
                "t={t}, n={num_clients} must yield scale factor {expected}"
            );
        }
    }

    fn json_number(haystack: &str, key: &str) -> u64 {
        haystack
            .split(key)
            .nth(1)
            .and_then(|rest| rest.split([',', '\n', '}']).next())
            .and_then(|value| value.trim().parse().ok())
            .unwrap_or_else(|| panic!("fixture is missing {key}"))
    }

    #[test]
    fn scale_factor_search_respects_the_invariant() {
        for (t, n) in [(1_000_000u64, 10u64), (1_000_000, 3), (100, 3)] {
            let scale = max_scale_factor(t, n).expect("a usable scale should exist");
            assert!(scale.is_power_of_two());
            assert!(validate_overflow_invariant(t, n, quantize_bound(scale)).is_ok());
            assert!(validate_overflow_invariant(t, n, quantize_bound(scale * 2)).is_err());
        }

        // 60 clients cannot be represented at all under t = 100.
        assert_eq!(max_scale_factor(100, 60), None);
    }
}
