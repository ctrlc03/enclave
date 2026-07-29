// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

use bb_proof_verification::{UltraHonkProof, UltraHonkVerificationKey, verify_honk_proof_non_zk};
use interfold_lib::math::commitments::compute_vk_hash;

/// Binds the four inner verification keys: user_data_encryption, weft, and the two
/// ciphertext sub-circuits. Regenerate with `pnpm compute:vk-hash` in `examples/weft`
/// after changing any of them, or after switching preset.
///
/// Without this the fold would verify *some* pair of proofs rather than these two, and
/// a prover could substitute a circuit that checks nothing.
pub global WEFT_FOLD_EXPECTED_KEY_HASH_INSECURE: Field =
    0x03fedafe4899d90e95792f4f437a563f57a18a895ffb730f44a99192662113ff;
pub global WEFT_FOLD_EXPECTED_KEY_HASH_SECURE: Field = 0;

/// Fold the encryption proof and the gradient-bounds proof into one on-chain proof.
///
/// Neither half is sufficient alone:
/// - `user_data_encryption` proves the ciphertext is a well-formed BFV encryption of
///   some plaintext, but says nothing about what that plaintext is.
/// - `weft` proves a plaintext is inside the round's gradient clamp, but says nothing
///   about it being the plaintext that was actually encrypted.
///
/// Binding them is the whole point: the two `assert`s below check that both proofs
/// refer to the same ciphertext and the same plaintext. Drop those and a participant
/// could prove bounds on a harmless vector while publishing an arbitrary one.
///
/// # Returns
/// The public-key commitment, so the contract can check the ciphertext was encrypted
/// under this round's committee key.
fn main(
    // user_data_encryption: [ct0_key_hash, ct1_key_hash, pk_commitment, ct_commitment, k1_commitment]
    user_data_encryption_verification_key: UltraHonkVerificationKey,
    user_data_encryption_proof: UltraHonkProof,
    user_data_encryption_public_inputs: [Field; 5],
    user_data_encryption_key_hash: Field,
    // weft: [max_grad_int, quotient_bound, ct_commitment, k1_commitment]
    weft_verification_key: UltraHonkVerificationKey,
    weft_proof: UltraHonkProof,
    weft_key_hash: Field,
    max_grad_int: pub Field,
    quotient_bound: pub Field,
    ct_commitment: Field,
    k1_commitment: Field,
) -> pub Field {
    verify_honk_proof_non_zk(
        user_data_encryption_verification_key,
        user_data_encryption_proof,
        user_data_encryption_public_inputs,
        user_data_encryption_key_hash,
    );
    verify_honk_proof_non_zk(
        weft_verification_key,
        weft_proof,
        [max_grad_int, quotient_bound, ct_commitment, k1_commitment],
        weft_key_hash,
    );

    // Same ciphertext in both proofs.
    assert(ct_commitment == user_data_encryption_public_inputs[3]);
    // Same plaintext in both proofs.
    assert(k1_commitment == user_data_encryption_public_inputs[4]);

    let mut vk_hashes = Vec::new();
    vk_hashes.push(user_data_encryption_key_hash);
    vk_hashes.push(weft_key_hash);
    vk_hashes.push(user_data_encryption_public_inputs[0]); // ct0_key_hash
    vk_hashes.push(user_data_encryption_public_inputs[1]); // ct1_key_hash

    let chain_key_hash = compute_vk_hash(vk_hashes);
    assert(
        (chain_key_hash == WEFT_FOLD_EXPECTED_KEY_HASH_INSECURE)
            | (chain_key_hash == WEFT_FOLD_EXPECTED_KEY_HASH_SECURE),
    );

    user_data_encryption_public_inputs[2]
}
