// End-to-end smoke test against a running local stack (Docker image or `npm run start:all`).
//   BASE_URL=http://localhost:8080 node test/e2e.mjs

const BASE = process.env.BASE_URL || "http://localhost:8080";
let failures = 0;

async function api(token, method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}
async function login(email, password) {
  const r = await api(null, "POST", "/auth/login", { email, password });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.data.error}`);
  return r.data.idToken;
}
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const health = await api(null, "GET", "/health");
check("health endpoint", health.status === 200 && health.data.ok, health.data.contractAddress);

const unauth = await api(null, "GET", "/elections");
check("API rejects unauthenticated calls", unauth.status === 401);

const admin = await login("admin@demo.local", "Admin@123");
const voter1 = await login("voter1@demo.local", "Voter@123");
const voter2 = await login("voter2@demo.local", "Voter@123");

const forbidden = await api(voter1, "GET", "/admin/system");
check("voters cannot use admin endpoints", forbidden.status === 403);

const sys = await api(admin, "GET", "/admin/system");
check("relayer is the contract admin", sys.data.relayerIsAdmin === true, `chain ${sys.data.chainId}`);

const list = await api(voter1, "GET", "/elections");
const election = list.data.elections.find((e) => e.phase === "open");
check("seeded election is open on-chain", Boolean(election?.chainElectionId), election?.name);
check("voter1 is eligible and has not voted", election?.me?.eligible === true && election?.me?.hasVoted === false);

const vote = await api(voter1, "POST", `/elections/${election.id}/vote`, { candidateId: 1 });
check("voter1 casts a vote (relayed, signed ballot)", vote.status === 200 && /^0x[0-9a-f]{64}$/.test(vote.data.txHash), vote.data.txHash || vote.data.error);

await sleep(500);
const receipt = await api(voter1, "GET", `/elections/${election.id}/receipt`);
check("vote receipt confirmed on-chain", receipt.data.status === "CONFIRMED", `block ${receipt.data.blockNumber}`);

const again = await api(voter1, "POST", `/elections/${election.id}/vote`, { candidateId: 2 });
check("second vote from same voter is rejected", again.status === 409, again.data.code);

const v2 = await api(voter2, "POST", `/elections/${election.id}/vote`, { candidateId: 1 });
check("voter2 casts a vote", v2.status === 200);
await sleep(500);

const after = await api(voter2, "GET", `/elections/${election.id}`);
check("on-chain tally is correct", JSON.stringify(after.data.results) === "[0,2,0]", JSON.stringify(after.data.results));

// A brand-new user who is not on the voter list
const email = `newvoter${Date.now()}@demo.local`;
const signup = await api(null, "POST", "/auth/signup", { email, password: "NewVoter@1" });
const nv = signup.data.idToken;
const enroll = await api(nv, "POST", "/me/enroll");
check("new user gets a voter Ethereum address", /^0x[0-9a-fA-F]{40}$/.test(enroll.data.ethAddress || ""), enroll.data.ethAddress);
const notEligible = await api(nv, "POST", `/elections/${election.id}/vote`, { candidateId: 0 });
check("unapproved voter cannot vote", notEligible.status === 403, notEligible.data.code);

// Admin creates a new election and approves the new voter
const now = Math.floor(Date.now() / 1000);
const created = await api(admin, "POST", "/admin/elections", { name: "E2E Election", candidates: ["Yes", "No"], startTime: now - 5, endTime: now + 3600 });
check("admin creates an election on-chain", created.status === 200, created.data.txHash || created.data.error);
await sleep(500);
const users = await api(admin, "GET", `/admin/users?electionId=${created.data.id}`);
const nvUser = users.data.users.find((u) => u.email === email);
const approve = await api(admin, "POST", `/admin/elections/${created.data.id}/voters`, { userIds: [nvUser.userId] });
check("admin approves the new voter on-chain", approve.data.added === 1);
await sleep(500);
const nvVote = await api(nv, "POST", `/elections/${created.data.id}/vote`, { candidateId: 0 });
check("approved new voter can vote", nvVote.status === 200, nvVote.data.error || "");

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
