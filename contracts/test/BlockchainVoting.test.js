const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const BALLOT_TYPES = {
  Ballot: [
    { name: "electionId", type: "uint256" },
    { name: "candidateId", type: "uint256" },
    { name: "voter", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
};

describe("BlockchainVoting", function () {
  let voting, admin, alice, bob, mallory, relayer;
  let start, end;

  async function domain() {
    const { chainId } = await ethers.provider.getNetwork();
    return { name: "BlockchainVoting", version: "1", chainId, verifyingContract: await voting.getAddress() };
  }

  beforeEach(async function () {
    [admin, alice, bob, mallory, relayer] = await ethers.getSigners();
    voting = await ethers.deployContract("BlockchainVoting");
    const now = await time.latest();
    start = now + 10;
    end = now + 3600;
    await voting.createElection("Student Council", ["Asha", "Ravi", "Meera"], start, end);
    await voting.registerVoters(1, [alice.address, bob.address]);
  });

  it("creates an election with candidates", async function () {
    const e = await voting.getElection(1);
    expect(e.name).to.equal("Student Council");
    expect(e.candidateCount).to.equal(3);
    expect(e.eligibleCount).to.equal(2);
    expect(await voting.getCandidates(1)).to.deep.equal(["Asha", "Ravi", "Meera"]);
  });

  it("only the admin can create elections and register voters", async function () {
    await expect(voting.connect(alice).createElection("X", ["a", "b"], start, end)).to.be.revertedWithCustomError(voting, "NotAdmin");
    await expect(voting.connect(alice).registerVoters(1, [mallory.address])).to.be.revertedWithCustomError(voting, "NotAdmin");
  });

  it("rejects elections with fewer than two candidates or a bad schedule", async function () {
    await expect(voting.createElection("X", ["a"], start, end)).to.be.revertedWithCustomError(voting, "NeedTwoCandidates");
    await expect(voting.createElection("X", ["a", "b"], end, start)).to.be.revertedWithCustomError(voting, "InvalidSchedule");
  });

  it("does not allow voting before the start time", async function () {
    await expect(voting.connect(alice).vote(1, 0)).to.be.revertedWithCustomError(voting, "ElectionNotActive");
  });

  it("enforces one address, one vote", async function () {
    await time.increaseTo(start);
    await expect(voting.connect(alice).vote(1, 1)).to.emit(voting, "VoteCast").withArgs(1, alice.address, 1);
    await expect(voting.connect(alice).vote(1, 2)).to.be.revertedWithCustomError(voting, "AlreadyVoted");
    expect(await voting.getResults(1)).to.deep.equal([0n, 1n, 0n]);
    expect((await voting.getElection(1)).totalVotes).to.equal(1);
  });

  it("rejects ineligible voters and invalid candidates", async function () {
    await time.increaseTo(start);
    await expect(voting.connect(mallory).vote(1, 0)).to.be.revertedWithCustomError(voting, "NotEligible");
    await expect(voting.connect(alice).vote(1, 9)).to.be.revertedWithCustomError(voting, "InvalidCandidate");
  });

  it("closes voting at the end time", async function () {
    await time.increaseTo(end);
    await expect(voting.connect(alice).vote(1, 0)).to.be.revertedWithCustomError(voting, "ElectionNotActive");
  });

  it("accepts a relayed EIP-712 ballot signed by the voter", async function () {
    await time.increaseTo(start);
    const deadline = (await time.latest()) + 600;
    const ballot = { electionId: 1, candidateId: 2, voter: bob.address, deadline };
    const sig = await bob.signTypedData(await domain(), BALLOT_TYPES, ballot);

    await expect(voting.connect(relayer).voteBySig(1, 2, bob.address, deadline, sig))
      .to.emit(voting, "VoteCast")
      .withArgs(1, bob.address, 2);
    expect(await voting.hasVoted(1, bob.address)).to.equal(true);

    // Replaying the same signature is blocked by the one-vote rule.
    await expect(voting.connect(relayer).voteBySig(1, 2, bob.address, deadline, sig)).to.be.revertedWithCustomError(voting, "AlreadyVoted");
  });

  it("rejects a ballot signed by someone else or with a tampered choice", async function () {
    await time.increaseTo(start);
    const deadline = (await time.latest()) + 600;
    const forged = await mallory.signTypedData(await domain(), BALLOT_TYPES, { electionId: 1, candidateId: 0, voter: alice.address, deadline });
    await expect(voting.voteBySig(1, 0, alice.address, deadline, forged)).to.be.revertedWithCustomError(voting, "InvalidSignature");

    const real = await alice.signTypedData(await domain(), BALLOT_TYPES, { electionId: 1, candidateId: 0, voter: alice.address, deadline });
    await expect(voting.voteBySig(1, 1, alice.address, deadline, real)).to.be.revertedWithCustomError(voting, "InvalidSignature");
  });

  it("rejects expired ballots", async function () {
    await time.increaseTo(start);
    const deadline = (await time.latest()) + 5;
    const sig = await alice.signTypedData(await domain(), BALLOT_TYPES, { electionId: 1, candidateId: 0, voter: alice.address, deadline });
    await time.increase(10);
    await expect(voting.voteBySig(1, 0, alice.address, deadline, sig)).to.be.revertedWithCustomError(voting, "SignatureExpired");
  });

  it("matches the on-chain ballot digest", async function () {
    const deadline = 9999999999;
    const ballot = { electionId: 1, candidateId: 1, voter: alice.address, deadline };
    const offChain = ethers.TypedDataEncoder.hash(await domain(), BALLOT_TYPES, ballot);
    expect(await voting.ballotDigest(1, 1, alice.address, deadline)).to.equal(offChain);
  });
});
