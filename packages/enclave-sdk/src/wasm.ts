import { bfv_encrypt_number, bfv_verifiable_encrypt_number } from "@gnosis-guild/e3-wasm";
import init from "@gnosis-guild/e3-wasm/init";

import type { BfvVerifiableEncryptionResult } from "./types";

/**
 * Encrypt a number using the BFV scheme
 * @param data - The number to encrypt
 * @param public_key - The public key to use for encryption
 * @returns The encrypted number
 */
export async function bfvEncryptNumber(
  data: bigint,
  public_key: Uint8Array,
): Promise<Uint8Array> {
  await init();
  return bfv_encrypt_number(data, public_key);
}

/**
 * Encrypt a number using the BFV scheme and generate circuit inputs for Greco
 * @param data - The number to encrypt
 * @param public_key - The public key to use for encryption
 * @returns The encrypted number and circuit inputs
 */
export async function bfvVerifiableEncryptNumber(
  data: bigint,
  public_key: Uint8Array,
): Promise<BfvVerifiableEncryptionResult> {
  await init();
  return bfv_verifiable_encrypt_number(data, public_key) as BfvVerifiableEncryptionResult;
}
