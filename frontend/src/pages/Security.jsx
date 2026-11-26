import React, { useState } from "react";
import { api, registerBiometric, webauthnSupported } from "../api.js";

function guessDevice() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone / iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows PC";
  return "This device";
}

export default function Security({ me, refreshMe }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const enroll = async () => {
    setBusy("enroll");
    setError("");
    try {
      await api("POST", "/me/enroll");
      await refreshMe();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  };

  const addBiometric = async () => {
    setBusy("bio");
    setError("");
    try {
      await registerBiometric(guessDevice());
      await refreshMe();
    } catch (e) {
      setError(e.name === "NotAllowedError" ? "Biometric registration was cancelled." : e.message);
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <h1 className="title">Your voter ID</h1>

      <section className="card">
        <div className="eyebrow">Step 1 · Ethereum voter address</div>
        {me.enrolled ? (
          <>
            <p>Your ballots are signed with this address. The link between it and your account is kept off-chain, so the public ledger never shows who you are.</p>
            <code
              className="addr full"
              onClick={() => {
                navigator.clipboard?.writeText(me.ethAddress);
                setCopied(true);
              }}
            >
              {me.ethAddress}
            </code>
            {copied && <span className="hint">Copied</span>}
            <p className="hint">Share this address with the election admin if they ask for it.</p>
          </>
        ) : (
          <>
            <p>Create a unique Ethereum address for voting. Its private key is generated and held in secure key storage (AWS KMS) and never leaves it.</p>
            <button className="primary" onClick={enroll} disabled={busy === "enroll"}>
              {busy === "enroll" ? "Creating…" : "Create my voter ID"}
            </button>
          </>
        )}
      </section>

      <section className="card">
        <div className="eyebrow">Step 2 · Biometric verification</div>
        <p>Use your fingerprint or face unlock to confirm each vote, so nobody else can vote from your phone.</p>
        {me.passkeys.length > 0 && (
          <ul className="passkeys">
            {me.passkeys.map((p) => (
              <li key={p.id}>
                🫆 {p.deviceName} <span className="hint">added {new Date(p.createdAt).toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        )}
        {webauthnSupported() ? (
          <button className={me.passkeys.length ? "secondary" : "primary"} onClick={addBiometric} disabled={busy === "bio"}>
            {busy === "bio" ? "Follow the prompt on your device…" : me.passkeys.length ? "Add another device" : "Set up fingerprint / face unlock"}
          </button>
        ) : (
          <p className="notice">This browser does not support passkeys. Open the app over HTTPS (or on localhost) in a recent browser.</p>
        )}
        <p className="hint">
          Policy:{" "}
          {me.stepUpMode === "required"
            ? "biometric verification is required to vote."
            : me.stepUpMode === "optional"
              ? "once you set it up, every vote will ask for it."
              : "not required on this server."}
        </p>
      </section>

      {error && <div className="card error">{error}</div>}
    </>
  );
}
