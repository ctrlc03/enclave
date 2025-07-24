import { bfv_encrypt_number, bfv_verifiable_encrypt_number } from "@gnosis-guild/e3-wasm";
import init from "@gnosis-guild/e3-wasm/init";

import type { BfvVerifiableEncryptionResult } from "./types";

export async function encryptNumber(
  data: bigint,
  public_key: Uint8Array,
): Promise<Uint8Array> {
  await init();
  return bfv_encrypt_number(data, public_key);
}

export async function verifiableEncryptNumber(
  data: bigint,
  public_key: Uint8Array,
): Promise<BfvVerifiableEncryptionResult> {
  await init();
  return bfv_verifiable_encrypt_number(data, public_key) as BfvVerifiableEncryptionResult;
}
