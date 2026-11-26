# Self-contained evaluator image: local Ethereum node (Hardhat) + smart contract + API + mobile web app.
#   docker build -t blockchain-voting:1.0 .
#   docker run --rm -p 8080:8080 blockchain-voting:1.0      ->  http://localhost:8080

# ---- 1. compile + test the smart contract -----------------------------------------------
FROM node:22-bookworm-slim AS contracts
ENV HARDHAT_DISABLE_TELEMETRY_PROMPT=true
WORKDIR /app/contracts
COPY contracts/package.json contracts/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY contracts/ ./
RUN mkdir -p ../backend/src/abi && npx hardhat test && node scripts/export-abi.js

# ---- 2. build the frontend -------------------------------------------------------------
FROM node:22-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- 3. backend production dependencies ------------------------------------------------
FROM node:22-bookworm-slim AS backend
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY backend/ ./

# ---- 4. runtime ------------------------------------------------------------------------
FROM node:22-bookworm-slim
LABEL org.opencontainers.image.title="Blockchain Voting" \
      org.opencontainers.image.description="Blockchain voting system - local evaluation build"
ENV NODE_ENV=production \
    APP_MODE=local \
    PORT=8080 \
    CONTRACTS_DIR=/app/contracts \
    FRONTEND_DIST=/app/frontend/dist \
    DATA_FILE=/tmp/blockchain-voting/local-db.json \
    STEP_UP_MODE=optional \
    HARDHAT_DISABLE_TELEMETRY_PROMPT=true
WORKDIR /app
COPY --chown=node:node --from=contracts /app/contracts /app/contracts
COPY --chown=node:node --from=backend /app/backend /app/backend
COPY --chown=node:node --from=contracts /app/backend/src/abi /app/backend/src/abi
COPY --chown=node:node --from=frontend /app/frontend/dist /app/frontend/dist
USER node
EXPOSE 8080 8545
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s \
  CMD node -e "fetch('http://localhost:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "backend/src/local/start.js"]
