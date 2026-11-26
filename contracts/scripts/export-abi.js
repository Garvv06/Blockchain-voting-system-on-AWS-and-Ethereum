// Copies the compiled ABI + bytecode into the backend so Lambda (and the deploy script) can use it.
const fs = require("fs");
const path = require("path");

const artifact = require("../artifacts/contracts/BlockchainVoting.sol/BlockchainVoting.json");
const out = path.join(__dirname, "..", "..", "backend", "src", "abi", "BlockchainVoting.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ abi: artifact.abi, bytecode: artifact.bytecode }, null, 2));
console.log("ABI written to", out);
