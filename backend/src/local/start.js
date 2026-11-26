// All-in-one starter used by the Docker image:
//   1. starts a local Ethereum node (Hardhat) on :8545
//   2. deploys the BlockchainVoting contract
//   3. seeds demo users + an open election
//   4. serves the API + mobile web app on :8080
//
// Set START_CHAIN=false with RPC_URL + CONTRACT_ADDRESS + RELAYER_PRIVATE_KEY to use an
// existing chain instead (e.g. Sepolia).

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACTS_DIR = process.env.CONTRACTS_DIR || path.resolve(__dirname, "../../../contracts");
const HARDHAT_ACCOUNT0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // public Hardhat test key

process.env.APP_MODE = "local";
process.env.RPC_URL ||= "http://127.0.0.1:8545";
process.env.RELAYER_PRIVATE_KEY ||= HARDHAT_ACCOUNT0;
process.env.DATA_FILE ||= "/tmp/blockchain-voting/local-db.json";
process.env.STEP_UP_MODE ||= "optional";
const startChain = process.env.START_CHAIN !== "false";
const seedDemo = process.env.SEED_DEMO !== "false";

async function waitForRpc(provider, seconds = 90) {
  for (let i = 0; i < seconds; i++) {
    try {
      return await provider.getBlockNumber();
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error(`Ethereum node did not start at ${process.env.RPC_URL}`);
}

async function main() {
  let chainProc;
  if (startChain) {
    // A fresh chain means fresh app data, otherwise the two would disagree.
    fs.rmSync(process.env.DATA_FILE, { force: true });
    const log = fs.openSync("/tmp/hardhat-node.log", "a");
    console.log("Starting local Ethereum node (Hardhat)...");
    chainProc = spawn("npx", ["hardhat", "node", "--hostname", "0.0.0.0", "--port", "8545"], {
      cwd: CONTRACTS_DIR,
      stdio: ["ignore", log, log],
    });
    chainProc.on("exit", (code) => {
      console.error(`Ethereum node exited (code ${code}). See /tmp/hardhat-node.log`);
      process.exit(1);
    });
  }

  const { JsonRpcProvider, Wallet, ContractFactory } = await import("ethers");
  const provider = new JsonRpcProvider(process.env.RPC_URL);
  const block = await waitForRpc(provider);
  console.log(`Ethereum node ready at ${process.env.RPC_URL} (block ${block})`);

  if (!process.env.CONTRACT_ADDRESS) {
    const { createRequire } = await import("node:module");
    const artifact = createRequire(import.meta.url)("../abi/BlockchainVoting.json");
    const wallet = new Wallet(process.env.RELAYER_PRIVATE_KEY, provider);
    const contract = await new ContractFactory(artifact.abi, artifact.bytecode, wallet).deploy();
    await contract.waitForDeployment();
    process.env.CONTRACT_ADDRESS = await contract.getAddress();
    console.log(`BlockchainVoting contract deployed at ${process.env.CONTRACT_ADDRESS}`);
  }

  const fresh = !fs.existsSync(process.env.DATA_FILE);
  if (seedDemo && fresh) {
    const { seed } = await import("./seed.js");
    await seed();
  }

  const { startServer } = await import("./server.js");
  await startServer();

  const stop = () => {
    chainProc?.kill();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
