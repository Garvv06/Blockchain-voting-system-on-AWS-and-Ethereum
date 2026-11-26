// Central configuration. Everything comes from environment variables so the same code runs
// in AWS Lambda (APP_MODE=aws) and in the local Docker image (APP_MODE=local).

const env = process.env;
const mode = env.APP_MODE === "local" ? "local" : "aws";

function list(v) {
  return (v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const frontendOrigins = list(env.FRONTEND_ORIGIN).filter((o) => o !== "*");

export const config = {
  mode,
  region: env.AWS_REGION || env.AWS_DEFAULT_REGION || "ap-south-1",

  // Storage
  tableName: env.TABLE_NAME || "BlockchainVoting",
  dataFile: env.DATA_FILE || "./data/local-db.json",

  // Blockchain
  rpcUrl: env.RPC_URL || "http://127.0.0.1:8545",
  chainId: env.CHAIN_ID ? Number(env.CHAIN_ID) : undefined,
  contractAddress: env.CONTRACT_ADDRESS || "",
  explorerTxUrl: env.EXPLORER_TX_URL || "", // e.g. https://sepolia.etherscan.io/tx/
  ballotTtlSeconds: Number(env.BALLOT_TTL_SECONDS || 600),

  // Keys
  relayerKmsKeyId: env.RELAYER_KMS_KEY_ID || "",
  relayerPrivateKey: env.RELAYER_PRIVATE_KEY || "", // local mode only
  voterKeyMode: env.VOTER_KEY_MODE || (mode === "local" ? "local" : "kms"), // kms | envelope | local
  masterKmsKeyId: env.MASTER_KMS_KEY_ID || "", // used by VOTER_KEY_MODE=envelope
  localMasterKey: env.LOCAL_MASTER_KEY || "local-dev-master-key-change-me",

  // Biometric step-up (WebAuthn)
  stepUpMode: env.STEP_UP_MODE || "optional", // required | optional | off
  rpName: env.RP_NAME || "Blockchain Voting",
  rpId: env.RP_ID || (frontendOrigins[0] ? new URL(frontendOrigins[0]).hostname : "localhost"),
  expectedOrigins: frontendOrigins.length ? frontendOrigins : ["http://localhost:8080", "http://localhost:5173"],

  // Local auth (replaces Cognito inside the Docker image)
  localJwtSecret: env.LOCAL_JWT_SECRET || "local-dev-jwt-secret-change-me",
};
