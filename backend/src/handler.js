// AWS Lambda entry point (API Gateway HTTP API, payload format 2.0).
// API Gateway validates the Cognito ID token (JWT authorizer) before this code runs;
// the verified claims arrive in event.requestContext.authorizer.jwt.claims.

import { HttpError, forbidden, unauthorized } from "./lib/errors.js";
import { routes } from "./routes.js";

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify(body),
  };
}

function parseGroups(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  // HTTP API flattens array claims to strings like "[admins voters]"
  return String(raw)
    .replace(/^\[|\]$/g, "")
    .split(/[\s,]+/)
    .filter(Boolean);
}

export function userFromClaims(claims) {
  if (!claims?.sub) return null;
  const groups = parseGroups(claims["cognito:groups"]);
  return { sub: claims.sub, email: claims.email || "", groups, isAdmin: groups.includes("admins") };
}

export async function handler(event) {
  try {
    const method = event.requestContext?.http?.method || event.httpMethod || "GET";
    let path = event.rawPath || event.path || "/";
    const stage = event.requestContext?.stage;
    if (stage && stage !== "$default" && path.startsWith(`/${stage}/`)) path = path.slice(stage.length + 1);

    if (method === "OPTIONS") return { statusCode: 204, body: "" };

    let body = {};
    if (event.body) {
      const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
      try {
        body = JSON.parse(raw);
      } catch {
        return json(400, { error: "Body must be JSON", code: "BAD_JSON" });
      }
    }

    const user = userFromClaims(event.requestContext?.authorizer?.jwt?.claims);
    const query = event.queryStringParameters || {};

    for (const route of routes) {
      if (route.method !== method) continue;
      const m = path.match(route.regex);
      if (!m) continue;
      if (!route.public && !user) throw unauthorized();
      if (route.admin && !user.isAdmin) throw forbidden();
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const result = await route.fn({ user, params, body, query });
      return json(200, result ?? {});
    }
    return json(404, { error: `No route for ${method} ${path}`, code: "NOT_FOUND" });
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message, code: e.code });
    console.error(e);
    return json(500, { error: "Internal server error", code: "INTERNAL" });
  }
}
