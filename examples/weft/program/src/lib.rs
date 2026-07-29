// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! WEFT secure process — one federated-learning round per E3.
//!
//! Each client publishes a single BFV ciphertext holding its quantized, clamped
//! gradient vector (one gradient per polynomial coefficient). The guest sums them
//! homomorphically; the committee threshold-decrypts the sum; the coordinator
//! divides by `n * S` and applies the SGD step.
//!
//! The aggregation itself is a plain ciphertext addition — all of WEFT's federated
//! learning semantics live in the encoding (see [`encoding`]) and in the round
//! parameters enforced by `FLAggregator.validate`.

pub mod encoding;

use e3_compute_provider::FHEInputs;
use e3_fhe_params::decode_bfv_params_arc;
use fhe::bfv::Ciphertext;
use fhe_traits::{DeserializeParametrized, Serialize};

/// Homomorphically sum every client's gradient ciphertext.
///
/// The chunk index carried alongside each ciphertext is unused: WEFT v1 is
/// single-ciphertext, so a model must fit in one ring's worth of coefficients
/// (512 slots on the insecure dev preset, 8192 on the production one). The
/// Interfold decryption path deserializes the published output with a single
/// `Ciphertext::from_bytes`, so emitting a multi-ciphertext blob here would not
/// survive threshold decryption.
pub fn fhe_processor(fhe_inputs: &FHEInputs) -> Vec<u8> {
    let params = decode_bfv_params_arc(&fhe_inputs.params).unwrap();

    let mut sum = Ciphertext::zero(&params);
    for (ciphertext_bytes, _index) in &fhe_inputs.ciphertexts {
        let ciphertext = Ciphertext::from_bytes(ciphertext_bytes, &params).unwrap();
        sum += &ciphertext;
    }

    sum.to_bytes()
}

#[cfg(test)]
mod tests {
    use super::encoding::{
        decode_aggregate, encode_gradients, max_scale_factor, quantize_bound,
        validate_overflow_invariant,
    };
    use super::*;
    use anyhow::Result;
    use e3_fhe_params::DEFAULT_BFV_PRESET;
    use e3_fhe_params::{build_bfv_params_arc, encode_bfv_params, BfvParamSet};
    use fhe::bfv::{Encoding, Plaintext, PublicKey, SecretKey};
    use fhe_traits::{FheDecoder, FheDecrypter, FheEncoder, FheEncrypter};
    use rand::rng;

    /// Three hospitals, one round, real BFV — the aggregate must match the mean of
    /// the plaintext gradients to within one quantization step.
    #[test]
    fn aggregates_encrypted_gradients() -> Result<()> {
        let mut rng = rng();

        let params_set: BfvParamSet = DEFAULT_BFV_PRESET.into();
        let params = build_bfv_params_arc(
            params_set.degree,
            params_set.plaintext_modulus,
            params_set.moduli,
            params_set.error1_variance,
        );

        let t = params_set.plaintext_modulus;
        let clients: Vec<Vec<f64>> = vec![
            vec![0.5, -0.25, 1.0, 0.0],
            vec![0.25, -0.5, -1.0, 0.125],
            vec![-0.75, 0.5, 0.5, -0.125],
        ];
        let num_clients = clients.len() as u64;

        // The scale factor is derived from the active preset, never hardcoded.
        let scale = max_scale_factor(t, num_clients).expect("preset must admit a scale factor");
        validate_overflow_invariant(t, num_clients, quantize_bound(scale))?;

        let secret_key = SecretKey::random(&params, &mut rng);
        let public_key = PublicKey::new(&secret_key, &mut rng);

        let mut ciphertexts = Vec::new();
        for gradients in &clients {
            let encoded = encode_gradients(gradients, params_set.degree, scale, t);
            let plaintext = Plaintext::try_encode(&encoded, Encoding::poly(), &params)?;
            ciphertexts.push((
                public_key.try_encrypt(&plaintext, &mut rng)?.to_bytes(),
                0u64,
            ));
        }

        let fhe_inputs = FHEInputs {
            params: encode_bfv_params(&params),
            ciphertexts,
        };

        let result = fhe_processor(&fhe_inputs);
        let decrypted = secret_key.try_decrypt(&Ciphertext::from_bytes(&result, &params)?)?;
        let aggregate = Vec::<u64>::try_decode(&decrypted, Encoding::poly())?;

        let tolerance = 1.0 / scale as f64;
        for index in 0..clients[0].len() {
            let expected: f64 = clients.iter().map(|c| c[index]).sum::<f64>() / num_clients as f64;
            let actual = decode_aggregate(aggregate[index], num_clients, scale, t);
            assert!(
                (actual - expected).abs() <= tolerance,
                "slot {index}: expected {expected}, got {actual}"
            );
        }

        // Unused slots stay at zero.
        assert_eq!(aggregate[clients[0].len()], 0);

        Ok(())
    }

    /// A round with a single participant still decrypts to that participant's own
    /// gradients — the aggregate provides no privacy at n = 1, which is why
    /// `FLAggregator.validate` requires at least two clients.
    #[test]
    fn single_client_round_is_the_identity() -> Result<()> {
        let mut rng = rng();

        let params_set: BfvParamSet = DEFAULT_BFV_PRESET.into();
        let params = build_bfv_params_arc(
            params_set.degree,
            params_set.plaintext_modulus,
            params_set.moduli,
            params_set.error1_variance,
        );
        let t = params_set.plaintext_modulus;
        let scale = max_scale_factor(t, 1).expect("preset must admit a scale factor");

        let secret_key = SecretKey::random(&params, &mut rng);
        let public_key = PublicKey::new(&secret_key, &mut rng);

        let gradients = vec![-0.5, 0.5];
        let encoded = encode_gradients(&gradients, params_set.degree, scale, t);
        let plaintext = Plaintext::try_encode(&encoded, Encoding::poly(), &params)?;
        let ciphertext = public_key.try_encrypt(&plaintext, &mut rng)?;

        let fhe_inputs = FHEInputs {
            params: encode_bfv_params(&params),
            ciphertexts: vec![(ciphertext.to_bytes(), 0)],
        };

        let result = fhe_processor(&fhe_inputs);
        let decrypted = secret_key.try_decrypt(&Ciphertext::from_bytes(&result, &params)?)?;
        let aggregate = Vec::<u64>::try_decode(&decrypted, Encoding::poly())?;

        for (index, gradient) in gradients.iter().enumerate() {
            let actual = decode_aggregate(aggregate[index], 1, scale, t);
            assert!((actual - gradient).abs() <= 1.0 / scale as f64);
        }

        Ok(())
    }
}
