// Biometric verification with WebAuthn passkeys (Face ID / Touch ID / Android fingerprint /
// Windows Hello). A successful check issues a single-use, 5-minute "step-up" token that the
// vote endpoint requires before a ballot is signed.

import crypto from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { config } from "./config.js";
import { getStore } from "./db.js";
import { badRequest } from "./errors.js";

const nowSec = () => Math.floor(Date.now() / 1000);
const userPk = (sub) => `USER#${sub}`;

export async function listPasskeys(sub) {
  return getStore().query(userPk(sub), "PASSKEY#");
}

async function saveChallenge(sub, challenge, purpose) {
  await getStore().put({ pk: userPk(sub), sk: "CHALLENGE", challenge, purpose, ttl: nowSec() + 300 });
}

async function takeChallenge(sub, purpose) {
  const item = await getStore().get(userPk(sub), "CHALLENGE");
  if (!item || item.purpose !== purpose) throw badRequest("Biometric challenge expired. Please try again.");
  await getStore().delete(userPk(sub), "CHALLENGE");
  return item.challenge;
}

export async function registrationOptions(user) {
  const existing = await listPasskeys(user.sub);
  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpId,
    userName: user.email || user.sub,
    userID: new TextEncoder().encode(user.sub),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
  await saveChallenge(user.sub, options.challenge, "register");
  return options;
}

export async function verifyRegistration(user, response, deviceName) {
  const expectedChallenge = await takeChallenge(user.sub, "register");
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: config.expectedOrigins,
    expectedRPID: config.rpId,
    requireUserVerification: true,
  });
  if (!result.verified) throw badRequest("Biometric registration could not be verified");
  const { credential } = result.registrationInfo;
  await getStore().put({
    pk: userPk(user.sub),
    sk: `PASSKEY#${credential.id}`,
    credentialId: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString("base64"),
    counter: credential.counter,
    transports: credential.transports || [],
    deviceName: deviceName || "This device",
    createdAt: new Date().toISOString(),
  });
  return { verified: true };
}

export async function authenticationOptions(user) {
  const passkeys = await listPasskeys(user.sub);
  if (!passkeys.length) throw badRequest("Register a biometric passkey first (Security tab)", "NO_PASSKEY");
  const options = await generateAuthenticationOptions({
    rpID: config.rpId,
    allowCredentials: passkeys.map((p) => ({ id: p.credentialId, transports: p.transports })),
    userVerification: "required",
  });
  await saveChallenge(user.sub, options.challenge, "auth");
  return options;
}

export async function verifyAuthentication(user, response) {
  const expectedChallenge = await takeChallenge(user.sub, "auth");
  const stored = await getStore().get(userPk(user.sub), `PASSKEY#${response.id}`);
  if (!stored) throw badRequest("Unknown passkey for this account");

  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: config.expectedOrigins,
    expectedRPID: config.rpId,
    requireUserVerification: true,
    credential: {
      id: stored.credentialId,
      publicKey: new Uint8Array(Buffer.from(stored.publicKey, "base64")),
      counter: stored.counter,
      transports: stored.transports,
    },
  });
  if (!result.verified) throw badRequest("Biometric verification failed");

  stored.counter = result.authenticationInfo.newCounter;
  stored.lastUsedAt = new Date().toISOString();
  await getStore().put(stored);

  const token = crypto.randomBytes(24).toString("base64url");
  await getStore().put({ pk: userPk(user.sub), sk: `STEPUP#${token}`, ttl: nowSec() + 300 });
  return { stepUpToken: token, expiresIn: 300 };
}

/** Throws unless the request carries a valid biometric step-up token (per STEP_UP_MODE). */
export async function requireStepUp(user, token) {
  if (config.stepUpMode === "off") return;
  if (config.stepUpMode === "optional") {
    const passkeys = await listPasskeys(user.sub);
    if (!passkeys.length) return; // no passkey registered: allowed in optional mode
  }
  if (!token) throw badRequest("Biometric verification required before voting", "STEP_UP_REQUIRED");
  const item = await getStore().get(userPk(user.sub), `STEPUP#${token}`);
  if (!item) throw badRequest("Biometric verification expired. Please verify again.", "STEP_UP_REQUIRED");
  await getStore().delete(userPk(user.sub), `STEPUP#${token}`); // single use
}
