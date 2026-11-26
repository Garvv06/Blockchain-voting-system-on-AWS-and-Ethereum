// Prints the Ethereum address of the KMS relayer/admin key and its balance.
// Fund this address with test ETH (Sepolia faucet) before deploying the contract.
//
//   RELAYER_KMS_KEY_ID=<key id> AWS_REGION=ap-south-1 RPC_URL=<rpc> node scripts/relayer-address.js

import { JsonRpcProvider, formatEther } from "ethers";
import { KmsSigner } from "../src/lib/kmsSigner.js";

const keyId = process.env.RELAYER_KMS_KEY_ID;
if (!keyId) {
  console.error("Set RELAYER_KMS_KEY_ID (CloudFormation output RelayerKmsKeyId)");
  process.exit(1);
}
const signer = await KmsSigner.create(keyId, null, process.env.AWS_REGION);
const address = await signer.getAddress();
console.log("Relayer / admin address:", address);
if (process.env.RPC_URL) {
  const balance = await new JsonRpcProvider(process.env.RPC_URL).getBalance(address);
  console.log("Balance:", formatEther(balance), "ETH");
}
