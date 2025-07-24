import { describe, expect, it } from "vitest";
import fs from "fs/promises";
import path from "path";

import { encryptNumber } from "../src";
import { verifiableEncryptNumber } from "../src/wasm";

describe("encryptNumber", () => {
  describe("bfv_encrypt_number", () => {
    it("should encrypt a number without crashing in a node environent", async () => {
      const buffer = await fs.readFile(
        path.resolve(__dirname, "./fixtures/pubkey.bin"),
      );
      const value = await encryptNumber(10n, Uint8Array.from(buffer));
      expect(value).to.be.an.instanceof(Uint8Array);
      expect(value.length).to.equal(27_674);
      // TODO: test the encryption is correct
    });
  });

  describe("bfv_verifiable_encrypt_number", () => {
    it("should encrypt a number without crashing in a node environent", async () => {
      const buffer = await fs.readFile(
        path.resolve(__dirname, "./fixtures/pubkey.bin"),
      );

      const value = await verifiableEncryptNumber(10n, Uint8Array.from(buffer));

      expect(value).to.be.an.instanceof(Object);
      expect(value.encrypted_vote).to.be.an.instanceof(Uint8Array);
      expect(value.circuit_inputs).to.be.a("string");
    });
  });
});
