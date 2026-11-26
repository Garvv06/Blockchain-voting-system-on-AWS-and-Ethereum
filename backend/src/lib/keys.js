// Voter key management. Each enrolled voter gets their own Ethereum address.
// The link between a person (Cognito user) and their address exists only in DynamoDB,
// so the public chain shows addresses, never identities.
//
// VOTER_KEY_MODE
//   kms       one KMS secp256k1 key per voter; private key never leaves KMS (default on AWS)
//   envelope  random key encrypted with a KMS master key, decrypted only to sign (cheaper)
//   local     random key encrypted with AES-256-GCM using LOCAL_MASTER_KEY (Docker/local only)

import crypto from "node:crypto";
import { Wallet } from "ethers";
import { config } from "./config.js";
import { KmsSigner } from "./kmsSigner.js";

let kmsClient;
async function kms() {
  if (!kmsClient) {
    const { KMSClient } = await import("@aws-sdk/client-kms");
    kmsClient = new KMSClient({ region: config.region });
  }
  return kmsClient;
}
async function kmsCmd(name, input) {
  const mod = await import("@aws-sdk/client-kms");
  return (await kms()).send(new mod[name](input));
}

function localKey() {
  return crypto.createHash("sha256").update(config.localMasterKey).digest();
}

export async function createVoterKey() {
  const mode = config.voterKeyMode;

  if (mode === "kms") {
    const res = await kmsCmd("CreateKeyCommand", {
      KeySpec: "ECC_SECG_P256K1",
      KeyUsage: "SIGN_VERIFY",
      Description: "Blockchain voting - voter signing key",
      Tags: [{ TagKey: "app", TagValue: "blockchain-voting" }],
    });
    const keyId = res.KeyMetadata.KeyId;
    const signer = new KmsSigner(keyId, null, await kms());
    return { keyRef: `kms:${keyId}`, address: await signer.getAddress() };
  }

  const wallet = Wallet.createRandom();
  const pk = Buffer.from(wallet.privateKey.slice(2), "hex");

  if (mode === "envelope") {
    if (!config.masterKmsKeyId) throw new Error("MASTER_KMS_KEY_ID is required for VOTER_KEY_MODE=envelope");
    const res = await kmsCmd("EncryptCommand", { KeyId: config.masterKmsKeyId, Plaintext: pk });
    return { keyRef: `env:${Buffer.from(res.CiphertextBlob).toString("base64")}`, address: wallet.address };
  }

  // local
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", localKey(), iv);
  const ct = Buffer.concat([cipher.update(pk), cipher.final()]);
  const blob = Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
  return { keyRef: `loc:${blob}`, address: wallet.address };
}

/** Returns an ethers Signer able to sign EIP-712 ballots for this voter. */
export async function getVoterSigner(keyRef) {
  const [kind, ...rest] = keyRef.split(":");
  const value = rest.join(":");

  if (kind === "kms") return new KmsSigner(value, null, await kms());

  if (kind === "env") {
    const res = await kmsCmd("DecryptCommand", { CiphertextBlob: Buffer.from(value, "base64") });
    return new Wallet("0x" + Buffer.from(res.Plaintext).toString("hex"));
  }

  if (kind === "loc") {
    const raw = Buffer.from(value, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", localKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const pk = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
    return new Wallet("0x" + pk.toString("hex"));
  }

  throw new Error("Unknown key reference type");
}
