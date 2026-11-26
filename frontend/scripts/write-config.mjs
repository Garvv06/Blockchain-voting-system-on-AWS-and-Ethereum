// Writes public/config.js for an AWS build from environment variables.
// Used by amplify.yml (Amplify Hosting build) and scripts/deploy-frontend.sh.
import fs from "node:fs";

const required = ["API_URL", "USER_POOL_ID", "USER_POOL_CLIENT_ID", "COGNITO_REGION"];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

const cfg = {
  mode: "aws",
  apiUrl: process.env.API_URL.replace(/\/$/, ""),
  region: process.env.COGNITO_REGION,
  userPoolId: process.env.USER_POOL_ID,
  userPoolClientId: process.env.USER_POOL_CLIENT_ID,
  explorerTxUrl: process.env.EXPLORER_TX_URL || "https://sepolia.etherscan.io/tx/",
  networkName: process.env.NETWORK_NAME || "Ethereum Sepolia",
};
fs.writeFileSync(new URL("../public/config.js", import.meta.url), `window.APP_CONFIG = ${JSON.stringify(cfg, null, 2)};\n`);
console.log("public/config.js written for", cfg.apiUrl);
