import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { PublicDecryptResults } from "@zama-fhe/relayer-sdk/node";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { FogHarness, FogToken } from "../types";

const ENTRY = 10_000_000n;
const SEED = 300_000_000n;
const MINT = 100_000_000n;

async function proved(handle: string): Promise<{ clear: bigint; encoded: string; proof: string }> {
  const result: PublicDecryptResults = await fhevm.publicDecrypt([handle]);
  const raw = result.clearValues[handle as keyof typeof result.clearValues];
  const clear = typeof raw === "boolean" ? (raw ? 1n : 0n) : BigInt(raw);
  return { clear, encoded: result.abiEncodedClearValues, proof: result.decryptionProof };
}

async function balanceOf(token: FogToken, tokenAddress: string, account: HardhatEthersSigner): Promise<bigint> {
  const handle = await token.confidentialBalanceOf(account.address);
  return fhevm.userDecryptEuint(FhevmType.euint64, handle, tokenAddress, account);
}

describe("Fog", function () {
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let house: HardhatEthersSigner;
  let token: FogToken;
  let fog: FogHarness;
  let tokenAddress: string;
  let fogAddress: string;

  before(async function () {
    this.timeout(300_000);
    const signers = await ethers.getSigners();
    house = signers[0];
    alice = signers[1];
    bob = signers[2];
  });

  beforeEach(async function () {
    this.timeout(300_000);
    if (!fhevm.isMock) {
      this.skip();
    }

    token = await ethers.deployContract("FogToken");
    tokenAddress = await token.getAddress();
    fog = await ethers.deployContract("FogHarness", [tokenAddress]);
    fogAddress = await fog.getAddress();

    await (await token.mint(house.address, SEED)).wait();
    await (await token.mint(alice.address, MINT)).wait();
    await (await token.mint(bob.address, MINT)).wait();

    const until = BigInt((await ethers.provider.getBlock("latest"))!.timestamp + 3600);
    await (await token.connect(house).setOperator(fogAddress, until)).wait();
    await (await token.connect(alice).setOperator(fogAddress, until)).wait();
    await (await token.connect(bob).setOperator(fogAddress, until)).wait();

    await seedHouse();
  });

  async function seedHouse() {
    const tx = await fog.connect(house).depositSeed(SEED);
    await tx.wait();
    const pending = await fog.pendingSeed();
    const proof = await proved(pending.got);
    expect(proof.clear).to.eq(SEED);
    await (await fog.finalizeSeed(proof.encoded, proof.proof)).wait();
    expect(await fog.houseFloat()).to.eq(SEED);
  }

  async function fundAs(account: HardhatEthersSigner): Promise<bigint> {
    const tx = await fog.connect(account).fund();
    const receipt = await tx.wait();
    const parsed = receipt!.logs
      .map((log) => {
        try {
          return fog.interface.parseLog(log);
        } catch {
          return null;
        }
      })
      .find((log) => log && log.name === "RaidFunded");
    const raidId = parsed!.args.raidId as bigint;
    const view = await fog.raid(raidId);
    const proof = await proved(view.funded);
    await (await fog.finalizeFund(raidId, proof.encoded, proof.proof)).wait();
    return raidId;
  }

  async function coefficients(raidId: bigint): Promise<{ a: number; b: number }> {
    const view = await fog.raid(raidId);
    const a = await proved(view.coeffA);
    const b = await proved(view.coeffB);
    return { a: Number(a.clear), b: Number(b.clear) };
  }

  function cells(a: number, b: number): number[] {
    const mines: number[] = [];
    for (let i = 0; i < 20; i++) mines.push((a * i + b) & 63);
    return mines;
  }

  async function step(account: HardhatEthersSigner, raidId: bigint, cell: number) {
    await (await fog.connect(account).step(cell)).wait();
    const view = await fog.raid(raidId);
    const proof = await proved(view.pendingHit);
    await (await fog.finalizeStep(raidId, proof.encoded, proof.proof)).wait();
    return proof.clear;
  }

  it("deals 20 distinct mines and keeps them sealed until the raid ends", async function () {
    const raidId = await fundAs(alice);
    const live = await fog.raid(raidId);
    expect(live.status).to.eq(2n); // Playing
    expect(live.unsealed).to.eq(false);
    await expect(fhevm.publicDecrypt([live.coeffA])).to.be.rejected;

    await (await fog.connect(alice).debugUnseal(raidId)).wait();
    const { a, b } = await coefficients(raidId);
    expect(a % 2).to.eq(1);
    const mines = cells(a, b);
    expect(new Set(mines).size).to.eq(20);
    mines.forEach((cell) => expect(cell).to.be.lessThan(64));
  });

  it("pays 18 cUSDT at depth 2 and unseals the map", async function () {
    const raidId = await fundAs(alice);
    await (await fog.connect(alice).debugUnseal(raidId)).wait();
    const { a, b } = await coefficients(raidId);
    const mines = new Set(cells(a, b));
    const safe = [...Array(64).keys()].filter((cell) => !mines.has(cell));

    expect(await step(alice, raidId, safe[0])).to.eq(0n);
    expect(await step(alice, raidId, safe[1])).to.eq(0n);
    expect((await fog.raid(raidId)).depth).to.eq(2);

    const before = await balanceOf(token, tokenAddress, alice);
    await (await fog.connect(alice).cashOut()).wait();
    const after = await balanceOf(token, tokenAddress, alice);
    expect(after - before).to.eq(18_000_000n);

    const done = await fog.raid(raidId);
    expect(done.status).to.eq(5n); // Cashed
    expect(done.unsealed).to.eq(true);
    expect(await fog.activeRaid(alice.address)).to.eq(0n);
    expect(await fog.houseFloat()).to.eq(SEED + ENTRY - 18_000_000n);
  });

  it("a mine pays nothing", async function () {
    const raidId = await fundAs(alice);
    await (await fog.connect(alice).debugUnseal(raidId)).wait();
    const { a, b } = await coefficients(raidId);
    const mine = cells(a, b)[0];

    const before = await balanceOf(token, tokenAddress, alice);
    expect(await step(alice, raidId, mine)).to.eq(1n);
    const after = await balanceOf(token, tokenAddress, alice);
    expect(after).to.eq(before);

    const done = await fog.raid(raidId);
    expect(done.status).to.eq(4n); // Bust
    expect(done.unsealed).to.eq(true);
    expect(await fog.houseFloat()).to.eq(SEED + ENTRY);
    expect(await fog.reserved()).to.eq(0n);
  });

  it("rejects a second step while one is still sealed", async function () {
    const raidId = await fundAs(alice);
    await (await fog.connect(alice).step(3)).wait();
    await expect(fog.connect(alice).step(4)).to.be.revertedWithCustomError(fog, "BadStatus");
    const view = await fog.raid(raidId);
    expect(view.status).to.eq(3n); // Stepping
  });

  it("rejects cash-out before any safe step", async function () {
    await fundAs(alice);
    await expect(fog.connect(alice).cashOut()).to.be.revertedWithCustomError(fog, "DepthEmpty");
  });

  it("refunds a short entry and does not deal", async function () {
    const broke = (await ethers.getSigners())[3];
    await (await token.mint(broke.address, 1)).wait();
    const until = BigInt((await ethers.provider.getBlock("latest"))!.timestamp + 3600);
    await (await token.connect(broke).setOperator(fogAddress, until)).wait();

    const tx = await fog.connect(broke).fund();
    const receipt = await tx.wait();
    const parsed = receipt!.logs
      .map((log) => {
        try {
          return fog.interface.parseLog(log);
        } catch {
          return null;
        }
      })
      .find((log) => log && log.name === "RaidFunded");
    const raidId = parsed!.args.raidId as bigint;
    const view = await fog.raid(raidId);
    const proof = await proved(view.funded);
    expect(proof.clear).to.eq(0n);
    await (await fog.finalizeFund(raidId, proof.encoded, proof.proof)).wait();

    const done = await fog.raid(raidId);
    expect(done.status).to.eq(6n); // Refunded
    expect(done.coeffA).to.eq(ethers.ZeroHash);
    expect(await fog.openCount()).to.eq(0n);
    expect(await balanceOf(token, tokenAddress, broke)).to.eq(1n);
  });

  it("refunds the entry when the house cannot cover 62 cUSDT", async function () {
    const before = await balanceOf(token, tokenAddress, alice);
    // Drain the float with a bust-sized reservation by replacing the seed accounting:
    // a second fog with a 10 cUSDT seed cannot open a 62 cUSDT raid.
    const thin = await ethers.deployContract("FogHarness", [tokenAddress]);
    const thinAddress = await thin.getAddress();
    const until = BigInt((await ethers.provider.getBlock("latest"))!.timestamp + 3600);
    await (await token.mint(house.address, 10_000_000)).wait();
    await (await token.connect(house).setOperator(thinAddress, until)).wait();
    await (await token.connect(alice).setOperator(thinAddress, until)).wait();

    await (await thin.connect(house).depositSeed(10_000_000)).wait();
    const pending = await thin.pendingSeed();
    const seedProof = await proved(pending.got);
    await (await thin.finalizeSeed(seedProof.encoded, seedProof.proof)).wait();

    await (await thin.connect(alice).fund()).wait();
    const raidId = await thin.activeRaid(alice.address);
    const view = await thin.raid(raidId);
    const proof = await proved(view.funded);
    expect(proof.clear).to.eq(ENTRY);
    await (await thin.finalizeFund(raidId, proof.encoded, proof.proof)).wait();

    const done = await thin.raid(raidId);
    expect(done.status).to.eq(6n);
    expect(await thin.houseFloat()).to.eq(10_000_000n);
    expect(await thin.openCount()).to.eq(0n);
    expect(await balanceOf(token, tokenAddress, alice)).to.eq(before);
  });

  it("rejects a bad decryption proof", async function () {
    await (await fog.connect(alice).fund()).wait();
    const raidId = await fog.activeRaid(alice.address);
    const view = await fog.raid(raidId);
    const proof = await proved(view.funded);
    const forged = "0x" + "11".repeat(32);
    await expect(fog.finalizeFund(raidId, proof.encoded, forged)).to.be.reverted;
  });

  it("rejects a repeated cell", async function () {
    const raidId = await fundAs(alice);
    await (await fog.connect(alice).debugUnseal(raidId)).wait();
    const { a, b } = await coefficients(raidId);
    const mines = new Set(cells(a, b));
    const safe = [...Array(64).keys()].find((cell) => !mines.has(cell))!;
    expect(await step(alice, raidId, safe)).to.eq(0n);
    await expect(fog.connect(alice).step(safe)).to.be.revertedWithCustomError(fog, "CellRepeated");
  });
});
