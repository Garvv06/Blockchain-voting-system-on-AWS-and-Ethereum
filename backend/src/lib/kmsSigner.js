// An ethers v6 Signer whose secp256k1 private key lives inside AWS KMS and never leaves it.
// KMS keys must be created with KeySpec=ECC_SECG_P256K1 and KeyUsage=SIGN_VERIFY.

import {
  AbstractSigner,
  Signature,
  Transaction,
  TypedDataEncoder,
  copyRequest,
  getAddress,
  getBytes,
  hashMessage,
  keccak256,
  recoverAddress,
  resolveAddress,
  toBeHex,
} from "ethers";

const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

// Parse an ASN.1 DER ECDSA signature: SEQUENCE { INTEGER r, INTEGER s }
export function parseDerSignature(der) {
  const buf = Buffer.from(der);
  let o = 0;
  if (buf[o++] !== 0x30) throw new Error("Invalid DER signature");
  let len = buf[o++];
  if (len & 0x80) o += len & 0x7f; // long-form length (not expected for ECDSA, but be safe)
  if (buf[o++] !== 0x02) throw new Error("Invalid DER signature (r)");
  const rLen = buf[o++];
  const r = BigInt("0x" + buf.subarray(o, o + rLen).toString("hex"));
  o += rLen;
  if (buf[o++] !== 0x02) throw new Error("Invalid DER signature (s)");
  const sLen = buf[o++];
  const s = BigInt("0x" + buf.subarray(o, o + sLen).toString("hex"));
  return { r, s };
}

// Ethereum address from a DER-encoded SubjectPublicKeyInfo (as returned by KMS GetPublicKey)
export function addressFromSpki(spki) {
  const buf = Buffer.from(spki);
  const point = buf.subarray(buf.length - 65);
  if (point[0] !== 0x04) throw new Error("Expected an uncompressed secp256k1 public key");
  return getAddress("0x" + keccak256(point.subarray(1)).slice(-40));
}

export class KmsSigner extends AbstractSigner {
  /**
   * @param {string} keyId  KMS key id / ARN / alias
   * @param {import('ethers').Provider|null} provider
   * @param {{send: Function}} client  a KMSClient (injectable for tests)
   */
  constructor(keyId, provider, client) {
    super(provider || null);
    this.keyId = keyId;
    this.client = client;
    this._address = null;
  }

  static async create(keyId, provider = null, region) {
    const { KMSClient } = await import("@aws-sdk/client-kms");
    return new KmsSigner(keyId, provider, new KMSClient(region ? { region } : {}));
  }

  connect(provider) {
    const s = new KmsSigner(this.keyId, provider, this.client);
    s._address = this._address;
    return s;
  }

  async _cmd(name, input) {
    const kms = await import("@aws-sdk/client-kms");
    return this.client.send(new kms[name](input));
  }

  async getAddress() {
    if (!this._address) {
      const res = await this._cmd("GetPublicKeyCommand", { KeyId: this.keyId });
      this._address = addressFromSpki(res.PublicKey);
    }
    return this._address;
  }

  async signDigest(digest) {
    const res = await this._cmd("SignCommand", {
      KeyId: this.keyId,
      Message: getBytes(digest),
      MessageType: "DIGEST",
      SigningAlgorithm: "ECDSA_SHA_256",
    });
    let { r, s } = parseDerSignature(res.Signature);
    if (s > SECP256K1_N / 2n) s = SECP256K1_N - s; // EIP-2: low-s form
    const address = await this.getAddress();
    for (const v of [27, 28]) {
      const sig = Signature.from({ r: toBeHex(r, 32), s: toBeHex(s, 32), v });
      if (recoverAddress(digest, sig) === address) return sig;
    }
    throw new Error("Could not compute the recovery id for the KMS signature");
  }

  async signTransaction(tx) {
    tx = copyRequest(tx);
    const address = await this.getAddress();
    if (tx.to) tx.to = await resolveAddress(tx.to, this);
    if (tx.from) {
      if (getAddress(await resolveAddress(tx.from, this)) !== address) throw new Error("transaction from address mismatch");
      delete tx.from;
    }
    const btx = Transaction.from(tx);
    btx.signature = await this.signDigest(btx.unsignedHash);
    return btx.serialized;
  }

  async signMessage(message) {
    return (await this.signDigest(hashMessage(message))).serialized;
  }

  async signTypedData(domain, types, value) {
    return (await this.signDigest(TypedDataEncoder.hash(domain, types, value))).serialized;
  }
}
