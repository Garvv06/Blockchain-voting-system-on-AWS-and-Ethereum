import { startAuthentication, startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { getIdToken } from "./auth.js";

const cfg = window.APP_CONFIG || { apiUrl: "/api" };
export const appConfig = cfg;

export async function api(method, path, body) {
  const token = await getIdToken();
  const res = await fetch(`${cfg.apiUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || data.message || `Request failed (${res.status})`);
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const webauthnSupported = () => browserSupportsWebAuthn();

/** Register this device's fingerprint / face unlock as a passkey. */
export async function registerBiometric(deviceName) {
  const optionsJSON = await api("POST", "/webauthn/register/options");
  const response = await startRegistration({ optionsJSON });
  return api("POST", "/webauthn/register/verify", { response, deviceName });
}

/** Ask for fingerprint / face unlock and return a single-use step-up token. */
export async function verifyBiometric() {
  const optionsJSON = await api("POST", "/webauthn/auth/options");
  const response = await startAuthentication({ optionsJSON });
  const { stepUpToken } = await api("POST", "/webauthn/auth/verify", { response });
  return stepUpToken;
}

export function shortAddr(a) {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";
}

export function fmtTime(sec) {
  return new Date(sec * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
