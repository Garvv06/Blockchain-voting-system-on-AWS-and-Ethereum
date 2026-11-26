import crypto from "node:crypto";
import { formatEther } from "ethers";
import { config } from "./lib/config.js";
import { getStore } from "./lib/db.js";
import { ConditionFailed, HttpError, badRequest, chainErrorMessage, conflict, notFound } from "./lib/errors.js";
import { createVoterKey, getVoterSigner } from "./lib/keys.js";
import {
  BALLOT_TYPES,
  ballotDomain,
  explorerLink,
  getChainId,
  getProvider,
  getRelayer,
  readContract,
  sendTx,
  txStatus,
} from "./lib/chain.js";
import * as webauthn from "./lib/webauthn.js";

const store = () => getStore();
const nowSec = () => Math.floor(Date.now() / 1000);
const iso = () => new Date().toISOString();

// ---------------------------------------------------------------- profiles

async function getProfile(user) {
  const pk = `USER#${user.sub}`;
  let p = await store().get(pk, "PROFILE");
  if (!p) {
    p = { pk, sk: "PROFILE", userId: user.sub, email: user.email, createdAt: iso(), gsi1pk: "USER", gsi1sk: iso() };
    try {
      await store().put(p, { ifNotExists: true });
    } catch (e) {
      if (!(e instanceof ConditionFailed)) throw e;
      p = await store().get(pk, "PROFILE");
    }
  } else if (user.email && p.email !== user.email) {
    p.email = user.email;
    await store().put(p);
  }
  return p;
}

function publicProfile(p) {
  return { userId: p.userId, email: p.email, enrolled: Boolean(p.ethAddress), ethAddress: p.ethAddress || null, enrolledAt: p.enrolledAt || null };
}

async function me({ user }) {
  const p = await getProfile(user);
  const passkeys = await webauthn.listPasskeys(user.sub);
  return {
    ...publicProfile(p),
    isAdmin: user.isAdmin,
    passkeys: passkeys.map((k) => ({ id: k.credentialId, deviceName: k.deviceName, createdAt: k.createdAt })),
    stepUpMode: config.stepUpMode,
  };
}

async function enroll({ user }) {
  const p = await getProfile(user);
  if (p.ethAddress) return publicProfile(p);

  const lock = { pk: p.pk, sk: "ENROLL_LOCK", ttl: nowSec() + 60 };
  try {
    await store().put(lock, { ifNotExists: true });
  } catch (e) {
    if (e instanceof ConditionFailed) throw conflict("Enrollment already in progress");
    throw e;
  }
  try {
    const { keyRef, address } = await createVoterKey();
    p.ethAddress = address;
    p.keyRef = keyRef;
    p.enrolledAt = iso();
    await store().put(p);
    return publicProfile(p);
  } finally {
    await store().delete(p.pk, "ENROLL_LOCK");
  }
}

// --------------------------------------------------------------- elections

async function resolveElection(meta) {
  if (meta.chainElectionId || meta.status === "FAILED" || !meta.txHash) return meta;
  const st = await txStatus(meta.txHash);
  if (st.status === "pending") return meta;
  if (st.status === "failed") {
    meta.status = "FAILED";
  } else {
    const c = readContract();
    for (const log of st.receipt.logs) {
      try {
        const parsed = c.interface.parseLog(log);
        if (parsed?.name === "ElectionCreated") meta.chainElectionId = Number(parsed.args.electionId);
      } catch {
        /* not ours */
      }
    }
    meta.status = meta.chainElectionId ? "ON_CHAIN" : "FAILED";
    meta.blockNumber = st.blockNumber;
  }
  await store().put(meta);
  return meta;
}

async function loadElection(id) {
  const meta = await store().get(`ELECTION#${id}`, "META");
  if (!meta) throw notFound("Election not found");
  return resolveElection(meta);
}

function phaseOf(start, end) {
  const now = nowSec();
  if (now < start) return "upcoming";
  if (now >= end) return "closed";
  return "open";
}

async function electionView(meta, user, profile) {
  const view = {
    id: meta.id,
    name: meta.name,
    description: meta.description || "",
    candidates: meta.candidates,
    startTime: meta.startTime,
    endTime: meta.endTime,
    status: meta.status,
    chainElectionId: meta.chainElectionId || null,
    txHash: meta.txHash,
    explorerUrl: explorerLink(meta.txHash),
    phase: meta.status === "ON_CHAIN" ? phaseOf(meta.startTime, meta.endTime) : meta.status === "FAILED" ? "failed" : "pending",
  };
  if (!meta.chainElectionId) return view;

  const c = readContract();
  const id = meta.chainElectionId;
  const [e, results] = await Promise.all([c.getElection(id), c.getResults(id)]);
  view.results = results.map(Number);
  view.totalVotes = Number(e.totalVotes);
  view.eligibleCount = Number(e.eligibleCount);
  view.contractAddress = config.contractAddress;

  if (profile?.ethAddress) {
    const [eligible, voted] = await Promise.all([c.isEligible(id, profile.ethAddress), c.hasVoted(id, profile.ethAddress)]);
    view.me = { eligible, hasVoted: voted };
    const receipt = await store().get(`ELECTION#${meta.id}`, `RECEIPT#${user.sub}`);
    if (receipt) view.me.receipt = { txHash: receipt.txHash, status: receipt.status, submittedAt: receipt.submittedAt, explorerUrl: explorerLink(receipt.txHash) };
  } else {
    view.me = { eligible: false, hasVoted: false, notEnrolled: true };
  }
  return view;
}

async function listElections({ user }) {
  const profile = await getProfile(user);
  const metas = await store().queryIndex("ELECTION");
  const views = await Promise.all(
    metas.map(async (m) => {
      try {
        return await electionView(await resolveElection(m), user, profile);
      } catch (e) {
        console.error("election view failed", m.id, e);
        return { id: m.id, name: m.name, candidates: m.candidates, phase: "error", error: chainErrorMessage(e) };
      }
    }),
  );
  return { elections: views };
}

async function getElection({ user, params }) {
  const profile = await getProfile(user);
  return electionView(await loadElection(params.id), user, profile);
}

function toEpoch(v, field) {
  if (v === undefined || v === null || v === "") return null;
  const t = typeof v === "number" ? v : Math.floor(new Date(v).getTime() / 1000);
  if (!Number.isFinite(t)) throw badRequest(`Invalid ${field}`);
  return t;
}

async function createElection({ body }) {
  const name = String(body.name || "").trim();
  const description = String(body.description || "").trim().slice(0, 1000);
  const candidates = (body.candidates || []).map((c) => String(c).trim()).filter(Boolean);
  if (!name) throw badRequest("Election name is required");
  if (name.length > 120) throw badRequest("Election name is too long");
  if (candidates.length < 2) throw badRequest("Add at least two candidates");
  if (candidates.length > 50) throw badRequest("At most 50 candidates");
  if (new Set(candidates.map((c) => c.toLowerCase())).size !== candidates.length) throw badRequest("Candidate names must be unique");

  const startTime = toEpoch(body.startTime, "start time") ?? nowSec();
  const endTime = toEpoch(body.endTime, "end time");
  if (!endTime) throw badRequest("End time is required");
  if (endTime <= startTime || endTime <= nowSec()) throw badRequest("End time must be in the future and after the start time");

  let txHash;
  try {
    txHash = await sendTx("createElection", [name, candidates, startTime, endTime]);
  } catch (e) {
    throw badRequest(`Blockchain rejected the election: ${chainErrorMessage(e, readContract())}`);
  }

  const id = crypto.randomUUID();
  const meta = {
    pk: `ELECTION#${id}`,
    sk: "META",
    id,
    name,
    description,
    candidates,
    startTime,
    endTime,
    txHash,
    status: "PENDING",
    createdAt: iso(),
    gsi1pk: "ELECTION",
    gsi1sk: iso(),
  };
  await store().put(meta);
  return { id, txHash, explorerUrl: explorerLink(txHash), status: "PENDING" };
}

async function approveVoters({ params, body }) {
  const meta = await loadElection(params.id);
  if (!meta.chainElectionId) throw conflict("The election is not confirmed on the blockchain yet. Try again in a few seconds.");
  const userIds = Array.isArray(body.userIds) ? body.userIds : [];
  if (!userIds.length) throw badRequest("Select at least one voter");

  const c = readContract();
  const toAdd = [];
  for (const userId of userIds) {
    const p = await store().get(`USER#${userId}`, "PROFILE");
    if (!p?.ethAddress) continue; // not enrolled yet
    if (await c.isEligible(meta.chainElectionId, p.ethAddress)) continue;
    toAdd.push(p);
  }
  if (!toAdd.length) return { added: 0, message: "Selected voters are already approved or not enrolled" };

  let txHash;
  try {
    txHash = await sendTx("registerVoters", [meta.chainElectionId, toAdd.map((p) => p.ethAddress)]);
  } catch (e) {
    throw badRequest(`Blockchain rejected the voter list: ${chainErrorMessage(e, c)}`);
  }
  for (const p of toAdd) {
    await store().put({ pk: meta.pk, sk: `VOTER#${p.userId}`, userId: p.userId, ethAddress: p.ethAddress, txHash, requestedAt: iso() });
  }
  return { added: toAdd.length, txHash, explorerUrl: explorerLink(txHash) };
}

async function listUsers({ query }) {
  const profiles = await store().queryIndex("USER");
  let meta = null;
  if (query.electionId) meta = await loadElection(query.electionId);
  const c = meta?.chainElectionId ? readContract() : null;

  const users = await Promise.all(
    profiles.map(async (p) => {
      const u = { ...publicProfile(p) };
      if (c && p.ethAddress) {
        const [eligible, voted] = await Promise.all([c.isEligible(meta.chainElectionId, p.ethAddress), c.hasVoted(meta.chainElectionId, p.ethAddress)]);
        u.eligible = eligible;
        u.hasVoted = voted;
        if (!eligible) u.approvalPending = Boolean(await store().get(meta.pk, `VOTER#${p.userId}`));
      }
      return u;
    }),
  );
  return { users };
}

async function systemInfo() {
  const info = { mode: config.mode, contractAddress: config.contractAddress || null, rpcConfigured: Boolean(config.rpcUrl) };
  try {
    const relayer = await getRelayer();
    const address = await relayer.getAddress();
    const [balance, block, chainId] = await Promise.all([getProvider().getBalance(address), getProvider().getBlockNumber(), getChainId()]);
    Object.assign(info, { relayerAddress: address, relayerBalanceEth: formatEther(balance), blockNumber: block, chainId });
    if (config.contractAddress) {
      const admin = await readContract().admin();
      info.contractAdmin = admin;
      info.relayerIsAdmin = admin.toLowerCase() === address.toLowerCase();
    }
  } catch (e) {
    info.error = chainErrorMessage(e);
  }
  return info;
}

// ------------------------------------------------------------------ voting

async function castVote({ user, params, body }) {
  const meta = await loadElection(params.id);
  if (!meta.chainElectionId) throw conflict("This election is not confirmed on the blockchain yet");
  const profile = await getProfile(user);
  if (!profile.ethAddress) throw badRequest("Create your voter ID first (Security tab)", "NOT_ENROLLED");

  const candidateId = Number(body.candidateId);
  if (!Number.isInteger(candidateId) || candidateId < 0 || candidateId >= meta.candidates.length) throw badRequest("Invalid candidate");
  if (phaseOf(meta.startTime, meta.endTime) !== "open") throw badRequest("Voting is not open for this election", "NOT_OPEN");

  const c = readContract();
  const electionId = meta.chainElectionId;
  const [eligible, voted] = await Promise.all([c.isEligible(electionId, profile.ethAddress), c.hasVoted(electionId, profile.ethAddress)]);
  if (!eligible) throw new HttpError(403, "You are not on the voter list for this election", "NOT_ELIGIBLE");
  if (voted) throw conflict("You have already voted in this election", "ALREADY_VOTED");

  await webauthn.requireStepUp(user, body.stepUpToken);

  // Lock so that two quick taps cannot submit two transactions.
  const receipt = { pk: meta.pk, sk: `RECEIPT#${user.sub}`, status: "SUBMITTING", submittedAt: iso() };
  try {
    await store().put(receipt, { ifNotExists: true });
  } catch (e) {
    if (!(e instanceof ConditionFailed)) throw e;
    const existing = await store().get(meta.pk, `RECEIPT#${user.sub}`);
    if (existing && existing.status !== "FAILED") throw conflict("Your vote has already been submitted", "ALREADY_VOTED");
    await store().put(receipt);
  }

  try {
    const signer = await getVoterSigner(profile.keyRef);
    const deadline = nowSec() + config.ballotTtlSeconds;
    const ballot = { electionId, candidateId, voter: profile.ethAddress, deadline };
    const signature = await signer.signTypedData(await ballotDomain(), BALLOT_TYPES, ballot);
    const txHash = await sendTx("voteBySig", [electionId, candidateId, profile.ethAddress, deadline, signature]);

    // The receipt stores only the transaction hash: the choice itself is on-chain under a
    // pseudonymous address and is never written next to the voter's identity.
    receipt.status = "SUBMITTED";
    receipt.txHash = txHash;
    await store().put(receipt);
    return { txHash, explorerUrl: explorerLink(txHash), status: "SUBMITTED" };
  } catch (e) {
    await store().delete(meta.pk, `RECEIPT#${user.sub}`);
    if (e instanceof HttpError) throw e;
    throw badRequest(`Vote was not recorded: ${chainErrorMessage(e, c)}`);
  }
}

async function getReceipt({ user, params }) {
  const meta = await loadElection(params.id);
  const receipt = await store().get(meta.pk, `RECEIPT#${user.sub}`);
  if (!receipt?.txHash) throw notFound("No vote receipt for this election");
  const st = await txStatus(receipt.txHash);
  if (st.status === "confirmed" && receipt.status !== "CONFIRMED") {
    receipt.status = "CONFIRMED";
    receipt.blockNumber = st.blockNumber;
    await store().put(receipt);
  } else if (st.status === "failed" && receipt.status !== "FAILED") {
    receipt.status = "FAILED";
    await store().put(receipt);
  }
  return { txHash: receipt.txHash, status: receipt.status, blockNumber: receipt.blockNumber || null, submittedAt: receipt.submittedAt, explorerUrl: explorerLink(receipt.txHash) };
}

// ------------------------------------------------------------------ routes

async function health() {
  return { ok: true, mode: config.mode, contractAddress: config.contractAddress || null, stepUpMode: config.stepUpMode };
}

export const routes = [
  ["GET", "/health", health, { public: true }],
  ["GET", "/me", me],
  ["POST", "/me/enroll", enroll],

  ["POST", "/webauthn/register/options", ({ user }) => webauthn.registrationOptions(user)],
  ["POST", "/webauthn/register/verify", ({ user, body }) => webauthn.verifyRegistration(user, body.response, body.deviceName)],
  ["POST", "/webauthn/auth/options", ({ user }) => webauthn.authenticationOptions(user)],
  ["POST", "/webauthn/auth/verify", ({ user, body }) => webauthn.verifyAuthentication(user, body.response)],

  ["GET", "/elections", listElections],
  ["GET", "/elections/:id", getElection],
  ["POST", "/elections/:id/vote", castVote],
  ["GET", "/elections/:id/receipt", getReceipt],

  ["POST", "/admin/elections", createElection, { admin: true }],
  ["POST", "/admin/elections/:id/voters", approveVoters, { admin: true }],
  ["GET", "/admin/users", listUsers, { admin: true }],
  ["GET", "/admin/system", systemInfo, { admin: true }],
].map(([method, pattern, fn, opts = {}]) => {
  const keys = [];
  const regex = new RegExp(
    "^" +
      pattern.replace(/:([a-zA-Z]+)/g, (_, k) => {
        keys.push(k);
        return "([^/]+)";
      }) +
      "/?$",
  );
  return { method, regex, keys, fn, ...opts };
});

