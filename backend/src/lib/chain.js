// Blockchain access. RPC_URL can point at:
//   - an Amazon Managed Blockchain (AMB) Access Ethereum node with token-based access
//     (https://<node-id>.t.ethereum.managedblockchain.<region>.amazonaws.com?billingtoken=<token>)
//   - any Ethereum JSON-RPC provider (Sepolia via Alchemy / Infura / etc.)
//   - the local Hardhat node inside the Docker image
//
// The relayer (contract admin) signs with a KMS key on AWS or a private key locally,
// and pays gas for every voter's signed ballot.

import { Contract, JsonRpcProvider, Wallet } from "ethers";
import { createRequire } from "node:module";
import { config } from "./config.js";
import { KmsSigner } from "./kmsSigner.js";

const require = createRequire(import.meta.url);
export const artifact = require("../abi/BlockchainVoting.json");

export const BALLOT_TYPES = {
  Ballot: [
    { name: "electionId", type: "uint256" },
    { name: "candidateId", type: "uint256" },
    { name: "voter", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
};

let provider, relayer, chainIdCache;

export function getProvider() {
  if (!provider) {
    provider = config.chainId
      ? new JsonRpcProvider(config.rpcUrl, config.chainId, { staticNetwork: true })
      : new JsonRpcProvider(config.rpcUrl);
  }
  return provider;
}

export async function getChainId() {
  if (!chainIdCache) chainIdCache = config.chainId || Number((await getProvider().getNetwork()).chainId);
  return chainIdCache;
}

export async function getRelayer() {
  if (!relayer) {
    if (config.relayerKmsKeyId) relayer = await KmsSigner.create(config.relayerKmsKeyId, getProvider(), config.region);
    else if (config.relayerPrivateKey) relayer = new Wallet(config.relayerPrivateKey, getProvider());
    else throw new Error("No relayer configured: set RELAYER_KMS_KEY_ID (AWS) or RELAYER_PRIVATE_KEY (local)");
  }
  return relayer;
}

export function readContract() {
  if (!config.contractAddress) throw new Error("CONTRACT_ADDRESS is not configured yet");
  return new Contract(config.contractAddress, artifact.abi, getProvider());
}

export async function writeContract() {
  return readContract().connect(await getRelayer());
}

export async function ballotDomain() {
  return {
    name: "BlockchainVoting",
    version: "1",
    chainId: await getChainId(),
    verifyingContract: config.contractAddress,
  };
}

const NONCE_ERRORS = /nonce|replacement|already known|underpriced/i;

/**
 * Send a relayer transaction. Retries on nonce collisions, which can happen when several
 * Lambda instances submit at the same moment. Returns the tx hash without waiting for mining.
 */
export async function sendTx(method, args) {
  const c = await writeContract();
  const signer = await getRelayer();
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await c[method].staticCall(...args); // surface reverts with a clear reason before paying gas
      const nonce = await getProvider().getTransactionCount(await signer.getAddress(), "pending");
      const tx = await c[method](...args, { nonce });
      return tx.hash;
    } catch (e) {
      lastErr = e;
      const msg = `${e?.shortMessage || ""} ${e?.message || ""}`;
      if (!NONCE_ERRORS.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
    }
  }
  throw lastErr;
}

/** pending | confirmed | failed, plus block number */
export async function txStatus(hash) {
  const receipt = await getProvider().getTransactionReceipt(hash);
  if (!receipt) return { status: "pending" };
  return { status: receipt.status === 1 ? "confirmed" : "failed", blockNumber: receipt.blockNumber, receipt };
}

export function explorerLink(hash) {
  return config.explorerTxUrl && hash ? `${config.explorerTxUrl}${hash}` : null;
}
