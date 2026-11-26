// Demo data for the evaluator image: one admin, three voters and an open election.
// Everything goes through the real API handler, so seeding also exercises the code paths.

import { handler } from "../handler.js";
import { createLocalUser } from "./localAuth.js";

async function call(user, method, rawPath, body) {
  const claims = { sub: user.sub, email: user.email, "cognito:groups": user.groups };
  const res = await handler({
    rawPath,
    requestContext: { http: { method }, authorizer: { jwt: { claims } } },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = JSON.parse(res.body || "{}");
  if (res.statusCode >= 400) throw new Error(`${method} ${rawPath} -> ${res.statusCode} ${data.error}`);
  return data;
}

export async function seed() {
  const admin = await createLocalUser("admin@demo.local", "Admin@123", ["admins"]);
  const voters = [];
  for (const n of [1, 2, 3]) voters.push(await createLocalUser(`voter${n}@demo.local`, "Voter@123"));

  await call(admin, "GET", "/me");
  for (const v of voters) await call(v, "POST", "/me/enroll");

  const now = Math.floor(Date.now() / 1000);
  const { id } = await call(admin, "POST", "/admin/elections", {
    name: "Student Council President 2026",
    description: "Demo election created at startup. voter1, voter2 and voter3 are on the voter list.",
    candidates: ["Aarav Sharma", "Diya Patel", "Kabir Singh"],
    startTime: now - 60,
    endTime: now + 7 * 24 * 3600,
  });
  await call(admin, "GET", `/elections/${id}`); // resolves the on-chain election id
  await call(admin, "POST", `/admin/elections/${id}/voters`, { userIds: voters.map((v) => v.sub) });

  console.log("Demo data ready:");
  console.log("  admin   admin@demo.local  / Admin@123");
  console.log("  voters  voter1@demo.local / Voter@123  (also voter2, voter3)");
}
