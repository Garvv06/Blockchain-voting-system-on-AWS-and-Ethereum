import React, { useCallback, useEffect, useState } from "react";
import { api, appConfig, fmtTime, shortAddr, verifyBiometric, webauthnSupported } from "../api.js";
import { go } from "../nav.js";
import { PhaseBadge } from "./Home.jsx";

function TxLink({ hash, url }) {
  if (!hash) return null;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer">
      <code>{shortAddr(hash)}</code> ↗
    </a>
  ) : (
    <code title={hash}>{shortAddr(hash)}</code>
  );
}

export default function Election({ id, me }) {
  const [e, setE] = useState(null);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [step, setStep] = useState(""); // biometric | signing | done
  const [voteError, setVoteError] = useState("");
  const [receipt, setReceipt] = useState(null);

  const load = useCallback(async () => {
    try {
      const data = await api("GET", `/elections/${id}`);
      setE(data);
      if (data.me?.receipt) setReceipt((r) => r || data.me.receipt);
    } catch (err) {
      setError(err.message);
    }
  }, [id]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  // Poll the receipt until the transaction is mined.
  useEffect(() => {
    if (!receipt || receipt.status === "CONFIRMED" || receipt.status === "FAILED") return;
    const t = setInterval(async () => {
      try {
        const r = await api("GET", `/elections/${id}/receipt`);
        setReceipt(r);
        if (r.status === "CONFIRMED") load();
      } catch {
        /* keep polling */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [receipt, id, load]);

  if (error) return <div className="card error">{error}</div>;
  if (!e) return <div className="card skeleton">Reading election from the blockchain…</div>;

  const needsBiometric = me.stepUpMode === "required" || (me.stepUpMode === "optional" && me.passkeys.length > 0);
  const canVote = e.phase === "open" && e.me?.eligible && !e.me?.hasVoted && !receipt;
  const total = (e.results || []).reduce((a, b) => a + b, 0);
  const leader = total ? Math.max(...e.results) : -1;

  const castVote = async () => {
    setVoteError("");
    try {
      let stepUpToken;
      if (needsBiometric) {
        if (!webauthnSupported()) throw new Error("This browser does not support biometric verification.");
        setStep("biometric");
        stepUpToken = await verifyBiometric();
      }
      setStep("signing");
      const r = await api("POST", `/elections/${id}/vote`, { candidateId: choice, stepUpToken });
      setReceipt({ ...r, status: "SUBMITTED" });
      setStep("done");
      setConfirming(false);
    } catch (err) {
      setStep("");
      setVoteError(err.name === "NotAllowedError" ? "Biometric check was cancelled." : err.message);
    }
  };

  return (
    <>
      <button className="link back" onClick={() => go("/")}>
        ← All elections
      </button>
      <section className="card">
        <PhaseBadge phase={e.phase} />
        <h1 className="title">{e.name}</h1>
        {e.description && <p>{e.description}</p>}
        <p className="meta">
          Opens {fmtTime(e.startTime)} · Closes {fmtTime(e.endTime)}
        </p>
      </section>

      {receipt && (
        <section className={`card receipt ${receipt.status === "CONFIRMED" ? "ok" : ""}`}>
          <div className="receipt-head">
            <span className="big">{receipt.status === "CONFIRMED" ? "✅" : receipt.status === "FAILED" ? "⚠️" : "⏳"}</span>
            <div>
              <strong>
                {receipt.status === "CONFIRMED" ? "Your vote is on the blockchain" : receipt.status === "FAILED" ? "Transaction failed" : "Recording your vote…"}
              </strong>
              <div className="meta">
                Transaction <TxLink hash={receipt.txHash} url={receipt.explorerUrl} />
                {receipt.blockNumber ? ` · block ${receipt.blockNumber}` : ""}
              </div>
            </div>
          </div>
          <p className="hint">Your receipt shows only the transaction. Your choice is stored on-chain under your pseudonymous voter address, not your name.</p>
        </section>
      )}

      {!receipt && e.me?.hasVoted && <section className="card receipt ok">✅ You have already voted in this election.</section>}
      {e.me?.notEnrolled && (
        <section className="card notice" onClick={() => go("/security")}>
          Create your voter ID to take part. →
        </section>
      )}
      {e.me && !e.me.notEnrolled && !e.me.eligible && <section className="card notice">You are not on the voter list for this election. Ask the election admin to approve you.</section>}

      <h2 className="section-title">{canVote ? "Choose a candidate" : "Candidates & live tally"}</h2>
      <div className="candidates">
        {e.candidates.map((name, i) => {
          const votes = e.results?.[i] ?? 0;
          const pct = total ? Math.round((votes / total) * 100) : 0;
          return (
            <label key={i} className={`candidate ${canVote ? "selectable" : ""} ${canVote && choice === i ? "chosen" : ""}`}>
              {canVote && <input type="radio" name="c" checked={choice === i} onChange={() => setChoice(i)} />}
              <div className="cand-body">
                <div className="row">
                  <span className="cand-name">{name}</span>
                  {!canVote && (
                    <span className="cand-votes">
                      {votes} vote{votes === 1 ? "" : "s"}
                      {e.phase === "closed" && votes === leader && total > 0 ? " 🏆" : ""}
                    </span>
                  )}
                </div>
                {!canVote && (
                  <div className="bar">
                    <div style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
            </label>
          );
        })}
      </div>

      {canVote && (
        <button className="primary sticky" disabled={choice === null} onClick={() => setConfirming(true)}>
          Review vote
        </button>
      )}

      <section className="card chain">
        <strong>On-chain record</strong>
        <dl>
          <dt>Network</dt>
          <dd>{appConfig.networkName || "Ethereum"}</dd>
          <dt>Contract</dt>
          <dd>
            <code>{shortAddr(e.contractAddress)}</code>
          </dd>
          <dt>Election #</dt>
          <dd>{e.chainElectionId ?? "pending"}</dd>
          <dt>Turnout</dt>
          <dd>
            {e.totalVotes ?? 0} / {e.eligibleCount ?? 0}
          </dd>
          <dt>Created in tx</dt>
          <dd>
            <TxLink hash={e.txHash} url={e.explorerUrl} />
          </dd>
        </dl>
      </section>

      {confirming && (
        <div className="sheet-backdrop" onClick={() => !step && setConfirming(false)}>
          <div className="sheet" onClick={(ev) => ev.stopPropagation()}>
            <h3>Confirm your vote</h3>
            <p>
              You are voting for <strong>{e.candidates[choice]}</strong> in <em>{e.name}</em>.
            </p>
            <p className="hint">Votes are final. They are signed with your voter key and written to Ethereum, where they cannot be changed.</p>
            {voteError && <p className="error">{voteError}</p>}
            <button className="primary" disabled={!!step} onClick={castVote}>
              {step === "biometric" ? "Waiting for fingerprint / face…" : step === "signing" ? "Signing & submitting…" : needsBiometric ? "Verify with biometrics & vote" : "Cast my vote"}
            </button>
            <button className="link" disabled={!!step} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
