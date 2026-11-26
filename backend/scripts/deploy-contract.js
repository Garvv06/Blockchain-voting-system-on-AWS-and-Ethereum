// Deploys BlockchainVoting using the KMS relayer key as the deployer, so the contract admin key
// never exists outside AWS KMS.
//
//   RELAYER_KMS_KEY_ID=<key id> AWS_REGION=ap-south-1 RPC_URL=<rpc> node scripts/deploy-contract.js
//
// (For a plain private key instead, set RELAYER_PRIVATE_KEY and leave RELAYER_KMS_KEY_ID unset.)

import { ContractFactory, JsonRpcProvider, Wallet, formatEther } from "ethers";
import { createRequire } from "node:module";
import { KmsSigner } from "../src/lib/kmsSigner.js";

const require = createRequire(import.meta.url);
const artifact = require("../src/abi/BlockchainVoting.json");

const rpc = process.env.RPC_URL;
if (!rpc) {
  console.error("Set RPC_URL");
  process.exit(1);
}
const provider = new JsonRpcProvider(rpc);
const signer = process.env.RELAYER_KMS_KEY_ID
  ? await KmsSigner.create(process.env.RELAYER_KMS_KEY_ID, provider, process.env.AWS_REGION)
  : new Wallet(process.env.RELAYER_PRIVATE_KEY, provider);

const address = await signer.getAddress();
const balance = await provider.getBalance(address);
const { chainId } = await provider.getNetwork();
console.log(`Deployer ${address} on chain ${chainId}, balance ${formatEther(balance)} ETH`);
if (balance === 0n) {
  console.error("Deployer has no ETH. Fund it from a faucet first (see README).");
  process.exit(1);
}

const contract = await new ContractFactory(artifact.abi, artifact.bytecode, signer).deploy();
console.log("Deploy tx:", contract.deploymentTransaction().hash, "- waiting for confirmation...");
await contract.waitForDeployment();
console.log("\nCONTRACT_ADDRESS =", await contract.getAddress());
