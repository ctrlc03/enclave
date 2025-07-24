use e3_encrypt::{bfv_encrypt_u64, bfv_verifiable_encrypt_u64};
use js_sys::Object;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
/// A function to encrypt a u64 value using BFV and default params.
///
/// # Arguments
///
/// * `data` - The data to encrypt - must be a u64
/// * `public_key` - The public key to be used for encryption
///
/// # Returns
///
/// Returns a `Result<Vec<u8>, JsValue>` containing the encrypted data and any errors.
///
/// # Panics
///
/// Panics if the data cannot be encrypted
pub fn bfv_encrypt_number(data: u64, public_key: Vec<u8>) -> Result<Vec<u8>, JsValue> {
    let encrypted_data =
        bfv_encrypt_u64(data, public_key).map_err(|e| JsValue::from_str(&format!("{}", e)))?;
    Ok(encrypted_data)
}

#[wasm_bindgen]
/// A function to encrypt a u64 value using BFV and default params and
/// generate circuit inputs for Greco
///
/// # Arguments
///
/// * `data` - The data to encrypt - must be a u64
/// * `public_key` - The public key to be used for encryption
///
/// # Returns
///
/// Returns a `Result<JsValue, JsValue>` containing the encrypted data, circuit inputs and any errors.
///
/// # Panics
///
/// Panics if the data cannot be encrypted
pub fn bfv_verifiable_encrypt_number(data: u64, public_key: Vec<u8>) -> Result<JsValue, JsValue> {
    let result = bfv_verifiable_encrypt_u64(data, public_key)
        .map_err(|e| JsValue::from_str(&format!("{}", e)))?;

    // Create JavaScript object
    let js_object = Object::new();

    // Set encrypted_vote as Uint8Array
    js_sys::Reflect::set(
        &js_object,
        &JsValue::from_str("encrypted_vote"),
        &js_sys::Uint8Array::from(result.encrypted_vote.as_slice()).into(),
    )
    .unwrap();

    // Set circuit_inputs as string
    js_sys::Reflect::set(
        &js_object,
        &JsValue::from_str("circuit_inputs"),
        &JsValue::from_str(&result.circuit_inputs),
    )
    .unwrap();

    Ok(js_object.into())
}
