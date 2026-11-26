import React, { useCallback, useEffect, useState } from "react";
import { api, shortAddr } from "../api.js";
import { PhaseBadge } from "./Home.jsx";

function toLocalInput(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function SystemPanel() {
  const [s, setS] = useState(null);
  useEffect(() => {
    api("GET", "/admin/system").then(setS).catch((e) => setS({ error: e.message }));
  }, []);
  if (!s) return <section className="card skeleton">Checking blockchain connection…</section>;
  return (
    <section className="card chain">
      <strong>Blockchain status</strong>
      {s.error && <p className="error">{s.error}</p>}
      <dl>
        <dt>Chain ID</dt>
        <dd>{s.chainId ?? "—"}</dd>
        <dt>Block</dt>
        <dd>{s.blockNumber ?? "—"}</dd>
        <dt>Contract</dt>
        <dd>
          <code>{s.contractAddress || "not configured"}</code>
        </dd>
        <dt>Relayer (admin)</dt>
        <dd>
          <code>{s.relayerAddress || "—"}</code>
        </dd>
        <dt>Relayer gas balance</dt>
        <dd>{s.relayerBalanceEth ? `${Number(s.relayerBalanceEth).toFixed(4)} ETH` : "—"}</dd>
        <dt>Relayer is contract admin</dt>
        <dd>{s.relayerIsAdmin === undefined ? "—" : s.relayerIsAdmin ? "Yes" : "No ⚠️"}</dd>
      </dl>
    </section>
  );
}

function CreateElection({ onCreated }) {
  const now = new Date();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [candidates, setCandidates] = useState(["", ""]);
  const [start, setStart] = useState(toLocalInput(now));
  const [end, setEnd] = useState(toLocalInput(new Date(now.getTime() + 24 * 3600 * 1000)));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const r = await api("POST", "/admin/elections", {
        name,
        description,
        candidates: candidates.filter((c) => c.trim()),
        startTime: new Date(start).toISOString(),
        endTime: new Date(end).toISOString(),
      });
      setMsg(`Election submitted to the blockchain (tx ${shortAddr(r.txHash)}).`);
      setName("");
      setDescription("");
      setCandidates(["", ""]);
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit}>
      <strong>New election</strong>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
      </label>
      <label>
        Description
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
      </label>
      <div className="label">Candidates</div>
      {candidates.map((c, i) => (
        <div className="row gap" key={i}>
          <input
            value={c}
            placeholder={`Candidate ${i + 1}`}
            onChange={(e) => setCandidates(candidates.map((x, j) => (j === i ? e.target.value : x)))}
          />
          {candidates.length > 2 && (
            <button type="button" className="icon" onClick={() => setCandidates(candidates.filter((_, j) => j !== i))}>
              ✕
            </button>
          )}
        </div>
      ))}
      <button type="button" className="link" onClick={() => setCandidates([...candidates, ""])}>
        + Add candidate
      </button>
      <div className="dates">
        <label>
          Opens
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label>
          Closes
          <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} required />
        </label>
      </div>
      {msg && <p className="notice">{msg}</p>}
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? "Writing to blockchain…" : "Create election on-chain"}
      </button>
    </form>
  );
}

function VoterList({ election }) {
  const [users, setUsers] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    api("GET", `/admin/users?electionId=${election.id}`)
      .then((d) => setUsers(d.users))
      .catch((e) => setMsg(e.message));
  }, [election.id]);

  useEffect(() => {
    setSelected(new Set());
    load();
  }, [load]);

  const approve = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await api("POST", `/admin/elections/${election.id}/voters`, { userIds: [...selected] });
      setMsg(r.added ? `${r.added} voter(s) submitted to the blockchain.` : r.message);
      setSelected(new Set());
      setTimeout(load, 2500);
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!election.chainElectionId) return <p className="hint">Waiting for the election to be confirmed on-chain…</p>;
  if (!users) return <p className="hint">Loading voters…</p>;

  return (
    <div className="voters">
      {users.map((u) => {
        const status = !u.enrolled ? "No voter ID yet" : u.hasVoted ? "Voted" : u.eligible ? "Approved" : u.approvalPending ? "Pending…" : "Not approved";
        const selectable = u.enrolled && !u.eligible;
        return (
          <label key={u.userId} className={`voter ${selectable ? "" : "disabled"}`}>
            <input
              type="checkbox"
              disabled={!selectable}
              checked={selected.has(u.userId)}
              onChange={(e) => {
                const s = new Set(selected);
                e.target.checked ? s.add(u.userId) : s.delete(u.userId);
                setSelected(s);
              }}
            />
            <div className="grow">
              <div>{u.email}</div>
              <code className="hint">{u.ethAddress ? shortAddr(u.ethAddress) : "—"}</code>
            </div>
            <span className={`pill ${u.eligible ? "ok" : "muted"}`}>{status}</span>
          </label>
        );
      })}
      {msg && <p className="notice">{msg}</p>}
      <button className="primary" disabled={!selected.size || busy} onClick={approve}>
        {busy ? "Submitting…" : `Approve ${selected.size || ""} voter${selected.size === 1 ? "" : "s"} on-chain`}
      </button>
      <p className="hint">Users appear here after they sign in once. They need a voter ID before you can approve them.</p>
    </div>
  );
}

export default function Admin() {
  const [elections, setElections] = useState(null);
  const [openId, setOpenId] = useState(null);

  const load = useCallback(() => {
    api("GET", "/elections").then((d) => setElections(d.elections));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <>
      <h1 className="title">Election admin</h1>
      <SystemPanel />
      <CreateElection onCreated={() => setTimeout(load, 1500)} />
      <h2 className="section-title">Manage voter lists</h2>
      {elections?.map((e) => (
        <section key={e.id} className="card">
          <div className="row" onClick={() => setOpenId(openId === e.id ? null : e.id)} style={{ cursor: "pointer" }}>
            <div>
              <PhaseBadge phase={e.phase} />
              <h3>{e.name}</h3>
              <p className="meta">
                {e.eligibleCount ?? 0} approved · {e.totalVotes ?? 0} voted
              </p>
            </div>
            <span>{openId === e.id ? "▲" : "▼"}</span>
          </div>
          {openId === e.id && <VoterList election={e} />}
        </section>
      ))}
    </>
  );
}
