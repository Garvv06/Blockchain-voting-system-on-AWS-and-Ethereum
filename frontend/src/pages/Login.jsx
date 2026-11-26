import React, { useState } from "react";
import { confirmSignUp, isAws, resendCode, signIn, signUp } from "../auth.js";

export default function Login({ onSignedIn }) {
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      let r;
      if (needsCode) r = await confirmSignUp(email, code.trim(), password);
      else if (mode === "signin") r = await signIn(email, password);
      else r = await signUp(email, password);
      if (r.needsConfirmation) {
        setNeedsCode(true);
        setInfo(`We emailed a verification code to ${email}.`);
      } else if (r.done) onSignedIn();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-hero">
        <img src="/icon.svg" alt="" />
        <h1>Blockchain Voting</h1>
        <p>One verified voter, one vote, recorded on Ethereum where anyone can audit the count.</p>
      </div>

      <form className="card" onSubmit={submit}>
        {!needsCode && (
          <div className="segmented">
            <button type="button" className={mode === "signin" ? "on" : ""} onClick={() => setMode("signin")}>
              Sign in
            </button>
            <button type="button" className={mode === "signup" ? "on" : ""} onClick={() => setMode("signup")}>
              Create account
            </button>
          </div>
        )}

        <label>
          Email
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={needsCode} />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            disabled={needsCode}
          />
        </label>
        {mode === "signup" && isAws && !needsCode && <p className="hint">At least 8 characters with upper and lower case letters, a number and a symbol.</p>}

        {needsCode && (
          <label>
            Verification code
            <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          </label>
        )}

        {info && <p className="notice">{info}</p>}
        {error && <p className="error">{error}</p>}

        <button className="primary" disabled={busy}>
          {busy ? "Please wait…" : needsCode ? "Verify & sign in" : mode === "signin" ? "Sign in" : "Create account"}
        </button>
        {needsCode && (
          <button type="button" className="link" onClick={() => resendCode(email).then(() => setInfo("A new code is on its way."))}>
            Resend code
          </button>
        )}
      </form>

      {!isAws && (
        <div className="card demo">
          <strong>Demo accounts</strong>
          <div className="demo-row" onClick={() => { setEmail("admin@demo.local"); setPassword("Admin@123"); setMode("signin"); }}>
            <span>admin@demo.local</span><code>Admin@123</code>
          </div>
          {[1, 2, 3].map((n) => (
            <div key={n} className="demo-row" onClick={() => { setEmail(`voter${n}@demo.local`); setPassword("Voter@123"); setMode("signin"); }}>
              <span>voter{n}@demo.local</span><code>Voter@123</code>
            </div>
          ))}
          <p className="hint">Tap a row to fill it in.</p>
        </div>
      )}
    </div>
  );
}
