import { test } from "node:test";
import assert from "node:assert/strict";
import { SigningKey, Transaction, TypedDataEncoder, Wallet, verifyMessage, recoverAddress } from "ethers";
import { KmsSigner, parseDerSignature, addressFromSpki } from "../src/lib/kmsSigner.js";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SPKI_PREFIX = Buffer.from("3056301006072a8648ce3d020106052b8104000a034200", "hex");

function derInt(n) {
  let hex = n.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  let b = Buffer.from(hex, "hex");
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return Buffer.concat([Buffer.from([0x02, b.length]), b]);
}

// Behaves like AWS KMS for GetPublicKey / Sign(DIGEST). Alternates between low-s and high-s
// signatures, because real KMS returns either.
function fakeKms(wallet) {
  let flip = false;
  return {
    async send(cmd) {
      const name = cmd.constructor.name;
      if (name === "GetPublicKeyCommand") {
        const pub = Buffer.from(SigningKey.computePublicKey(wallet.privateKey, false).slice(2), "hex");
        return { PublicKey: Buffer.concat([SPKI_PREFIX, pub]) };
      }
      if (name === "SignCommand") {
        const sig = wallet.signingKey.sign(cmd.input.Message);
        const r = BigInt(sig.r);
        let s = BigInt(sig.s);
        if ((flip = !flip)) s = N - s; // high-s variant
        const body = Buffer.concat([derInt(r), derInt(s)]);
        return { Signature: Buffer.concat([Buffer.from([0x30, body.length]), body]) };
      }
      throw new Error("unexpected command " + name);
    },
  };
}

test("derives the same address as the private key", async () => {
  const w = Wallet.createRandom();
  const s = new KmsSigner("key", null, fakeKms(w));
  assert.equal(await s.getAddress(), w.address);
});

test("signs messages, typed data and transactions recoverable to the KMS address", async () => {
  const w = Wallet.createRandom();
  const s = new KmsSigner("key", null, fakeKms(w));

  for (let i = 0; i < 4; i++) {
    const sig = await s.signMessage(`hello ${i}`);
    assert.equal(verifyMessage(`hello ${i}`, sig), w.address);
  }

  const domain = { name: "BlockchainVoting", version: "1", chainId: 31337, verifyingContract: w.address };
  const types = { Ballot: [{ name: "electionId", type: "uint256" }, { name: "candidateId", type: "uint256" }] };
  const value = { electionId: 1, candidateId: 2 };
  const tsig = await s.signTypedData(domain, types, value);
  assert.equal(recoverAddress(TypedDataEncoder.hash(domain, types, value), tsig), w.address);

  const raw = await s.signTransaction({ to: w.address, value: 1n, nonce: 0, gasLimit: 21000n, chainId: 11155111n, maxFeePerGas: 10n, maxPriorityFeePerGas: 1n, type: 2 });
  assert.equal(Transaction.from(raw).from, w.address);
});

test("parses DER and SPKI helpers", () => {
  const { r, s } = parseDerSignature(Buffer.from("3006020101020102", "hex"));
  assert.equal(r, 1n);
  assert.equal(s, 2n);
  const w = Wallet.createRandom();
  const pub = Buffer.from(SigningKey.computePublicKey(w.privateKey, false).slice(2), "hex");
  assert.equal(addressFromSpki(Buffer.concat([SPKI_PREFIX, pub])), w.address);
});
