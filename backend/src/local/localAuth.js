// Local stand-in for Amazon Cognito, used only inside the Docker image / local dev.
// Issues HS256 JWTs with the same claims Cognito puts in its ID token (sub, email, cognito:groups).

import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { config } from "../lib/config.js";
import { getStore } from "../lib/db.js";
import { ConditionFailed, badRequest, conflict, unauthorized } from "../lib/errors.js";

const secret = () => new TextEncoder().encode(config.localJwtSecret);

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString("hex");
}

export async function createLocalUser(email, password, groups = []) {
  email = String(email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest("Enter a valid email");
  if (String(password || "").length < 8) throw badRequest("Password must be at least 8 characters");
  const salt = crypto.randomBytes(16).toString("hex");
  const item = {
    pk: `LOCALUSER#${email}`,
    sk: "CRED",
    sub: crypto.randomUUID(),
    email,
    salt,
    passwordHash: hashPassword(password, salt),
    groups,
  };
  try {
    await getStore().put(item, { ifNotExists: true });
  } catch (e) {
    if (e instanceof ConditionFailed) throw conflict("An account with this email already exists");
    throw e;
  }
  return item;
}

export async function issueToken(user) {
  return new SignJWT({ email: user.email, "cognito:groups": user.groups })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.sub)
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(secret());
}

export async function login(email, password) {
  email = String(email || "").trim().toLowerCase();
  const item = await getStore().get(`LOCALUSER#${email}`, "CRED");
  if (!item) throw unauthorized("Incorrect email or password");
  const candidate = Buffer.from(hashPassword(String(password || ""), item.salt), "hex");
  if (!crypto.timingSafeEqual(candidate, Buffer.from(item.passwordHash, "hex"))) throw unauthorized("Incorrect email or password");
  return { idToken: await issueToken(item), email: item.email, groups: item.groups };
}

export async function verifyToken(token) {
  const { payload } = await jwtVerify(token, secret());
  return payload;
}
