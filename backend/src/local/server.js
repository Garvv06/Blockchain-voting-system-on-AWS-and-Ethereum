// Local adapter: serves the frontend and turns HTTP requests into API Gateway-style events
// for the very same Lambda handler. Used by the Docker image; not deployed to AWS.

import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "../lib/config.js";
import { HttpError } from "../lib/errors.js";
import { handler } from "../handler.js";
import { createLocalUser, login, verifyToken } from "./localAuth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const FRONTEND_DIST = process.env.FRONTEND_DIST || path.resolve(__dirname, "../../../frontend/dist");

export function createApp() {
  const app = express();
  app.use(express.json({ limit: "256kb" }));

  const wrap = (fn) => async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      res.status(status).json({ error: e.message, code: e.code || "ERROR" });
    }
  };

  app.post("/api/auth/signup", wrap(async (req) => {
    await createLocalUser(req.body.email, req.body.password);
    return login(req.body.email, req.body.password);
  }));
  app.post("/api/auth/login", wrap((req) => login(req.body.email, req.body.password)));

  app.all("/api/*", async (req, res) => {
    let claims;
    const auth = req.headers.authorization || "";
    if (auth.startsWith("Bearer ")) {
      try {
        claims = await verifyToken(auth.slice(7));
      } catch {
        return res.status(401).json({ error: "Session expired. Please sign in again.", code: "UNAUTHORIZED" });
      }
    }
    const event = {
      rawPath: req.path.replace(/^\/api/, "") || "/",
      requestContext: { http: { method: req.method }, authorizer: claims ? { jwt: { claims } } : undefined },
      queryStringParameters: req.query,
      body: req.body && Object.keys(req.body).length ? JSON.stringify(req.body) : undefined,
    };
    const result = await handler(event);
    res.status(result.statusCode).set(result.headers || {}).send(result.body);
  });

  // Runtime config for the frontend (same build works for local and AWS)
  app.get("/config.js", (_req, res) => {
    res.type("application/javascript").send(
      `window.APP_CONFIG = ${JSON.stringify({
        mode: "local",
        apiUrl: "/api",
        explorerTxUrl: config.explorerTxUrl,
        networkName: process.env.NETWORK_NAME || "Local Hardhat Ethereum",
      })};`,
    );
  });

  if (fs.existsSync(FRONTEND_DIST)) {
    app.use(express.static(FRONTEND_DIST));
    app.get("*", (_req, res) => res.sendFile(path.join(FRONTEND_DIST, "index.html")));
  }
  return app;
}

export function startServer() {
  return new Promise((resolve) => {
    const server = createApp().listen(PORT, "0.0.0.0", () => {
      console.log(`\n  Blockchain Voting is running on http://localhost:${PORT}\n`);
      resolve(server);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer();
}
