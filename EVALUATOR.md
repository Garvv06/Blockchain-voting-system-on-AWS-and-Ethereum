# Blockchain Voting System: evaluation guide

Team: Kush Chaudhary · Garvkrishna Gupta · Nakul Garg

You only need **Docker Desktop** (Windows / macOS) or Docker Engine (Linux). No AWS account or internet connection is required.

## 1. Load and start

```bash
docker load -i blockchain-voting-1.0.tar.gz
docker run --rm -p 8080:8080 blockchain-voting:1.0
```

Wait for `Blockchain Voting is running on http://localhost:8080` (about 15–30 s), then open
**http://localhost:8080** in Chrome, Edge or Safari. Use the browser's mobile view (F12 → device toolbar) to see the phone layout.

Startup starts a local Ethereum blockchain, deploys the smart contract, and creates demo data.

| Account | Password | Role |
|---|---|---|
| admin@demo.local | Admin@123 | Election admin |
| voter1@demo.local | Voter@123 | Approved voter |
| voter2@demo.local | Voter@123 | Approved voter |
| voter3@demo.local | Voter@123 | Approved voter |

Tap a row on the sign-in screen to fill in the credentials.

## 2. Suggested test script

1. **Vote:** sign in as `voter1` → *Student Council President 2026* → pick a candidate → *Review vote* → *Cast my vote*.
   A receipt appears with the transaction hash and block number. The tally updates from the blockchain.
2. **One vote per voter:** the same voter can no longer vote. The contract rejects a second ballot from the same address.
3. **Biometric confirmation:** as `voter2`, open *Voter ID* → *Set up fingerprint / face unlock* (needs Windows Hello,
   Touch ID, or a phone/security key). Every vote from that account then needs a biometric check.
4. **Eligibility:** *Create account* with a new email → *Voter ID* → *Create my voter ID*. That user sees
   "Not on voter list" and cannot vote.
5. **Admin:** sign in as `admin` → *Admin* tab → see blockchain status, create a new election, open it, tick the new user
   → *Approve voters on-chain*. Now that user can vote.

Automated check (optional, needs Node.js 18+, from the project's `backend/` folder):
`BASE_URL=http://localhost:8080 node test/e2e.mjs` runs 16 checks.

## Notes

* Port 8080 busy? Run `docker run --rm -p 9000:8080 -e FRONTEND_ORIGIN=http://localhost:9000 blockchain-voting:1.0` and open http://localhost:9000.
* Each container start begins with a fresh blockchain and fresh demo data.
* In the AWS deployment, the same code uses Amazon Cognito for sign-in, AWS KMS for keys, DynamoDB for storage,
  API Gateway + Lambda for the API, Amplify for hosting, and Ethereum (Sepolia / Amazon Managed Blockchain) for the ledger.
