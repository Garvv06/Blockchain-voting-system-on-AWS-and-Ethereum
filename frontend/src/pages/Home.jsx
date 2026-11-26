import React, { useEffect, useState } from "react";
import { api, fmtTime, shortAddr } from "../api.js";
import { go } from "../nav.js";

export function PhaseBadge({ phase }) {
  const label = { open: "Voting open", upcoming: "Upcoming", closed: "Closed", pending: "Confirming on chain", failed: "Failed", error: "Unavailable" }[phase] || phase;
  return <span className={`badge ${phase}`}>{label}</span>;
}

function myStatus(e) {
  if (!e.me) return null;
  if (e.me.notEnrolled) return <span className="pill muted">Create voter ID to vote</span>;
  if (e.me.hasVoted) return <span className="pill ok">✓ You voted</span>;
  if (e.me.eligible) return <span className="pill go">You're on the voter list</span>;
  return <span className="pill muted">Not on voter list</span>;
}

export default function Home({ me }) {
  const [elections, setElections] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () =>
      api("GET", "/elections")
        .then((d) => alive && setElections(d.elections))
        .catch((e) => alive && setError(e.message));
    load();
    const t = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return (
    <>
      <section className="idcard" onClick={() => go("/security")}>
        <div>
          <div className="eyebrow">Voter ID</div>
          <div className="who">{me.email}</div>
          {me.enrolled ? <code className="addr">{shortAddr(me.ethAddress)}</code> : <span className="cta">Tap to create your voter ID →</span>}
        </div>
        <div className="idcard-icons">
          <span className={me.enrolled ? "on" : ""}>{me.enrolled ? "✓ Address" : "No address"}</span>
          <span className={me.passkeys.length ? "on" : ""}>{me.passkeys.length ? "✓ Biometric" : "No biometric"}</span>
        </div>
      </section>

      <h2 className="section-title">Elections</h2>
      {error && <div className="card error">{error}</div>}
      {!elections && !error && <div className="card skeleton">Loading elections from the blockchain…</div>}
      {elections && !elections.length && <div className="card empty">No elections yet.</div>}
      {elections?.map((e) => (
        <article key={e.id} className="card election" onClick={() => go(`/election/${e.id}`)}>
          <div className="row">
            <PhaseBadge phase={e.phase} />
            {myStatus(e)}
          </div>
          <h3>{e.name}</h3>
          {e.startTime && (
            <p className="meta">
              {fmtTime(e.startTime)} → {fmtTime(e.endTime)}
            </p>
          )}
          {e.totalVotes !== undefined && (
            <p className="meta">
              {e.totalVotes} of {e.eligibleCount} registered voters have voted · {e.candidates.length} candidates
            </p>
          )}
        </article>
      ))}
    </>
  );
}
