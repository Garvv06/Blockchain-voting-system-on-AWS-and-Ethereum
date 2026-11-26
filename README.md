# Blockchain Voting System

A secure, transparent voting platform that combines AWS serverless services with an Ethereum
smart contract. Each eligible voter gets a unique Ethereum address, and the contract enforces
**one address, one vote**. Votes are counted on-chain, where anyone can audit them, and a
mobile-first web app with biometric (fingerprint / face) confirmation makes voting convenient.

Team: Kush Chaudhary (1024180007) · Garvkrishna Gupta (1024180015) · Nakul Garg (1024180008)

---

## 1. Architecture

```
 Mobile Voting App ──► AWS Amplify (hosting) ──► Amazon API Gateway ──► AWS Lambda ──► Amazon Managed Blockchain / Ethereum RPC ──► Ethereum
        │                                         (JWT authorizer)          │
        ▼                                                                    ▼
 Amazon Cognito (sign-in)          AWS KMS (secp256k1 signing keys) ◄──────┤
                                                                            ▼
                                                                    Amazon DynamoDB
```

| PDF component | What it does in this build | Where |
|---|---|---|
| Mobile Voting App | React PWA, mobile-first, installable on a phone's home screen | `frontend/` |
| AWS Amplify | Hosts the app; Amplify Auth library talks to Cognito | `amplify.yml`, `scripts/deploy-frontend.sh` |
| Amazon Cognito | Email sign-up and verification, sign-in, `admins` group | `infra/template.yaml` |
| AWS KMS | Contract admin/relayer key and one key per voter (ECC_SECG_P256K1). Private keys never leave KMS | `backend/src/lib/kmsSigner.js`, `keys.js` |
| Amazon API Gateway | HTTP API; validates Cognito JWTs before Lambda runs | `infra/template.yaml` |
| AWS Lambda | API logic: enrolment, election admin, ballot signing, relaying transactions | `backend/src/handler.js`, `routes.js` |
| Amazon DynamoDB | Off-chain data: voter profile ↔ address mapping, passkeys, election metadata, receipts | `backend/src/lib/db.js` |
| Amazon Managed Blockchain + Ethereum | `BlockchainVoting.sol`: elections, voter list, one vote per address, on-chain tally | `contracts/` |
| Biometric verification | WebAuthn passkeys (Face ID / Touch ID / Android fingerprint / Windows Hello) | `backend/src/lib/webauthn.js` |

### How a vote is cast

1. The voter signs in through Cognito and creates a **voter ID**. Lambda creates a KMS secp256k1 key, and its Ethereum address becomes the voter's address.
2. The admin approves voters for an election. `registerVoters()` puts their **addresses** (never their names) on-chain.
3. The voter picks a candidate and confirms with **fingerprint / face** (WebAuthn). This returns a single-use, 5-minute token.
4. Lambda has the voter's KMS key sign an **EIP-712 ballot** `(electionId, candidateId, voter, deadline)`.
5. The relayer KMS key submits `voteBySig()` and pays the gas, so voters never need ETH. The contract checks the signature, eligibility and the voting window, and rejects a second vote from the same address.
6. The voter gets a receipt (transaction hash). DynamoDB stores only the hash, never the choice. The choice exists on-chain under a pseudonymous address.

> **Note on Amazon Managed Blockchain (AMB).** AWS has announced end of support for AMB: it stopped
> accepting new customers on **29 Oct 2026**, existing customers keep access until **29 Sep 2027**, and AMB Access
> Ethereum now serves **Mainnet only** (no testnets). The code therefore talks to Ethereum through a plain
> `RPC_URL`:
> * **Existing AMB customers:** use your AMB node's token-based URL
>   `https://<node-id>.t.ethereum.managedblockchain.<region>.amazonaws.com?billingtoken=<accessor-token>` (Mainnet = real ETH).
> * **Everyone else (recommended for a college project):** use **Ethereum Sepolia** through any JSON-RPC provider
>   (Alchemy, Infura, QuickNode…). It is the same Ethereum code and tooling, with free test ETH.

---

## 2. Repository layout

```
contracts/            Solidity contract + Hardhat tests (11 tests)
backend/              Lambda handler (Node.js 22, ESM)
  src/handler.js      Lambda entry point
  src/routes.js       API routes
  src/lib/            config, DynamoDB store, KMS signer, keys, chain, WebAuthn
  src/local/          Local adapter used by Docker (Express, Cognito stand-in, seeding)
  scripts/            relayer-address.js, deploy-contract.js (deploy with the KMS key)
  test/               KMS signer unit tests + end-to-end API test
frontend/             React + Vite mobile web app (Amplify Auth for Cognito)
infra/template.yaml   AWS SAM / CloudFormation template
scripts/              deploy-backend.sh, deploy-frontend.sh
amplify.yml           Amplify Hosting build spec (Git-connected option)
Dockerfile            Self-contained evaluator image
```

### API

| Method | Path | Who |
|---|---|---|
| GET | `/health` | public |
| GET | `/me` · POST `/me/enroll` | voter |
| POST | `/webauthn/register/options` · `/register/verify` · `/auth/options` · `/auth/verify` | voter |
| GET | `/elections` · `/elections/{id}` · `/elections/{id}/receipt` | voter |
| POST | `/elections/{id}/vote` `{candidateId, stepUpToken}` | voter |
| POST | `/admin/elections` · `/admin/elections/{id}/voters` | admin |
| GET | `/admin/users?electionId=` · `/admin/system` | admin |

---

## 3. Run it locally without Docker (development)

Requires Node.js 22.

```bash
cd contracts && npm ci && npm test && npm run compile   # compile, run 11 tests, export ABI to backend
cd ../frontend && npm ci && npm run build
cd ../backend && npm ci
npm run start:all        # local chain + contract + demo data + app on http://localhost:8080
npm run e2e              # (another terminal) 16 end-to-end checks
```

For frontend hot reload, keep `start:all` running and run `npm run dev` in `frontend/` (http://localhost:5173).

---

## 4. Deploy on AWS

### Prerequisites

* An AWS account and **AWS CLI v2** configured (`aws configure`) with admin-level permissions.
* **AWS SAM CLI** (`sam --version`), **Node.js 22**, `zip` and `curl`.
* An **Ethereum RPC URL**: create a free Sepolia app at Alchemy or Infura and copy the HTTPS URL
  (or your AMB token-based URL, see the note above).
* The examples use region **ap-south-1 (Mumbai)**. Change `AWS_REGION` if you need another one.

```bash
export AWS_REGION=ap-south-1
export STACK=blockchain-voting
export RPC_URL="https://eth-sepolia.g.alchemy.com/v2/<your-key>"
export CHAIN_ID=11155111
```

### Step 1: Test and compile the contract

```bash
cd contracts && npm ci && npm test && npm run compile && cd ..
cd backend && npm ci && npm test && cd ..
```

### Step 2: Deploy the backend (Cognito, API Gateway, Lambda, DynamoDB, KMS)

```bash
./scripts/deploy-backend.sh
```

The script prints the stack outputs: `ApiUrl`, `UserPoolId`, `UserPoolClientId`, `RelayerKmsKeyId`.

### Step 3: Fund the relayer (contract admin) address

```bash
export RELAYER_KMS_KEY_ID=$(aws cloudformation describe-stacks --stack-name $STACK --region $AWS_REGION \
  --query "Stacks[0].Outputs[?OutputKey=='RelayerKmsKeyId'].OutputValue" --output text)
cd backend && node scripts/relayer-address.js
```

Send about **0.05 Sepolia ETH** to the printed address from a Sepolia faucet (Google Cloud Web3 faucet,
Alchemy faucet…). This ETH pays gas for creating elections, approving voters and relaying votes.

### Step 4: Deploy the smart contract (signed by KMS)

```bash
node scripts/deploy-contract.js        # still inside backend/
export CONTRACT_ADDRESS=0x...          # copy from the output
cd ..
```

### Step 5: Point the backend at the contract

```bash
./scripts/deploy-backend.sh
```

### Step 6: Deploy the mobile app to AWS Amplify

```bash
./scripts/deploy-frontend.sh
```

This creates an Amplify app (first run only), builds the frontend with your Cognito and API settings,
uploads it, and prints the URL, for example `https://main.d1abc2def3.amplifyapp.com`.

*(Alternative: push the repo to GitHub, connect it in the Amplify console, set the app root to `frontend`,
and add the environment variables `API_URL`, `USER_POOL_ID`, `USER_POOL_CLIENT_ID` and `COGNITO_REGION`.
`amplify.yml` handles the build.)*

### Step 7: Lock CORS and biometric verification to your app URL

WebAuthn passkeys are bound to the site's domain, so the backend must know the app URL:

```bash
export FRONTEND_ORIGIN=https://main.<app-id>.amplifyapp.com
STEP_UP_MODE=required ./scripts/deploy-backend.sh
```

### Step 8: Create the first admin

1. Open the app URL on your phone, choose **Create account**, and verify your email with the code.
2. Add yourself to the `admins` group:
   ```bash
   USER_POOL_ID=$(aws cloudformation describe-stacks --stack-name $STACK --region $AWS_REGION \
     --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text)
   aws cognito-idp admin-add-user-to-group --user-pool-id $USER_POOL_ID \
     --username you@example.com --group-name admins --region $AWS_REGION
   ```
3. Sign out and back in. The **Admin** tab appears.

### Step 9: Run an election

1. Voters create accounts, then **Voter ID → Create my voter ID** and **Set up fingerprint / face unlock**.
2. Admin → **New election** (name, candidates, open/close times) → **Create election on-chain**.
3. Admin → open the election → tick voters → **Approve voters on-chain**.
4. Voters open the election → choose → **Review vote** → biometric prompt → receipt with an Etherscan link.

### Costs (approximate)

* Lambda, API Gateway, DynamoDB, Cognito and Amplify stay within free-tier levels for a class demo.
* KMS: about **$1 per key per month**, prorated hourly. `VOTER_KEY_MODE=kms` creates one key per voter. For
  many voters, deploy with `VOTER_KEY_MODE=envelope` (one KMS key encrypts all voter keys).
* Sepolia gas is free test ETH. Mainnet (AMB) costs real ETH.

### Clean up

```bash
sam delete --stack-name $STACK --region $AWS_REGION
aws amplify delete-app --app-id <app-id> --region $AWS_REGION
# The relayer key is retained on purpose (it is the contract admin). Schedule deletion when done:
aws kms schedule-key-deletion --key-id $RELAYER_KMS_KEY_ID --pending-window-in-days 7 --region $AWS_REGION
# Voter keys are tagged app=blockchain-voting; schedule their deletion the same way.
```

---

## 5. Package everything as a Docker image for the evaluator

The image is self-contained. When it starts it:

1. runs a local Ethereum node (Hardhat, chain id 31337),
2. deploys `BlockchainVoting.sol`,
3. seeds an admin, three voters and an open election,
4. serves the API (the same Lambda handler code) and the mobile app on **port 8080**.

No AWS account or internet connection is needed to run it. Cognito and KMS are replaced by local
equivalents (`APP_MODE=local`): JWTs with Cognito-identical claims and AES-encrypted keys. Every other line of code is the code deployed to AWS.

### Build

```bash
docker build -t blockchain-voting:1.0 .
```

The build also runs the 11 contract tests and fails if any of them fail.

> **Building on an Apple Silicon Mac?** The evaluator's PC is probably Intel/AMD, so build for that:
> `docker buildx build --platform linux/amd64 -t blockchain-voting:1.0 --load .`

### Try it yourself

```bash
docker run --rm -p 8080:8080 blockchain-voting:1.0
# open http://localhost:8080
# optional automated check (from backend/):  BASE_URL=http://localhost:8080 npm run e2e
```

### Export it as a single file to submit

```bash
docker save blockchain-voting:1.0 | gzip > blockchain-voting-1.0.tar.gz     # about 250 MB
```

Submit `blockchain-voting-1.0.tar.gz` together with **`EVALUATOR.md`**. The evaluator runs:

```bash
docker load -i blockchain-voting-1.0.tar.gz
docker run --rm -p 8080:8080 blockchain-voting:1.0
```

On Windows, `gzip` isn't needed: `docker save -o blockchain-voting-1.0.tar blockchain-voting:1.0`.

### Or publish it to a registry (no large file to send)

```bash
# Docker Hub (multi-architecture: works on Intel/AMD and Apple Silicon)
docker login
docker buildx build --platform linux/amd64,linux/arm64 -t <dockerhub-user>/blockchain-voting:1.0 --push .
# evaluator:  docker run --rm -p 8080:8080 <dockerhub-user>/blockchain-voting:1.0
```

Amazon ECR Public works the same way (`aws ecr-public create-repository`, then tag and push to
`public.ecr.aws/<alias>/blockchain-voting:1.0`).

### Container options

| Variable | Default | Meaning |
|---|---|---|
| `STEP_UP_MODE` | `optional` | `required` / `optional` (asked once a passkey exists) / `off` |
| `FRONTEND_ORIGIN` | `http://localhost:8080` | Set this if you map a different port or host, e.g. `-p 9000:8080 -e FRONTEND_ORIGIN=http://localhost:9000` (biometrics check the origin) |
| `SEED_DEMO` | `true` | Create demo users and election |
| `START_CHAIN` | `true` | `false` + `RPC_URL`, `CONTRACT_ADDRESS`, `RELAYER_PRIVATE_KEY` to use an external chain such as Sepolia |

Expose `-p 8545:8545` as well if you want to inspect the chain with MetaMask (chain id 31337). The demo chain is
in-memory, so each container start begins with a fresh chain and fresh demo data.

---

## 6. Security notes and limitations

* **Privacy:** the chain sees only pseudonymous addresses. The address ↔ person mapping lives in DynamoDB
  (encrypted at rest, accessible only to the Lambda role). Like most account-based e-voting designs, the operator
  holding that table could link a voter to their ballot, so this is pseudonymity, not cryptographic ballot secrecy.
  Zero-knowledge schemes such as MACI or Semaphore are the next step if full secrecy is required.
* **Live tally:** results are public on-chain while voting is open (transparency by design).
* **Relayer:** a single relayer key signs all transactions. Concurrent submissions retry on nonce collisions,
  which is enough for class-scale load. For high volume, put an SQS FIFO queue in front of the relayer.
* **Biometrics** require HTTPS (Amplify provides it) or `localhost`. On a phone, open the Amplify URL.
* The contract enforces eligibility, the voting window, valid candidates, signature validity and one vote per address.
  The backend repeats these checks only to give friendlier error messages.
