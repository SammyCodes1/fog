import { ethers, fhevm, network } from "hardhat";

const CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";
const UNDERLYING = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0";
const SEED = 300_000_000n;

/// Mints mock USDT, shields it, and credits the Fog house with 300 cUSDT.
async function main() {
  if (network.name !== "sepolia") {
    throw new Error("Run with --network sepolia");
  }
  const fogAddress = process.env.FOG_ADDRESS;
  if (!fogAddress) throw new Error("Set FOG_ADDRESS to the deployed Fog contract");

  const [seeder] = await ethers.getSigners();
  const underlying = new ethers.Contract(
    UNDERLYING,
    ["function mint(address to, uint256 amount)", "function approve(address spender, uint256 amount) returns (bool)"],
    seeder,
  );
  const wrapper = new ethers.Contract(
    CUSDT,
    ["function wrap(address to, uint256 amount) returns (bytes32)", "function setOperator(address operator, uint48 until)"],
    seeder,
  );
  const fog = await ethers.getContractAt("Fog", fogAddress, seeder);

  let pending = await fog.pendingSeed();
  if (!pending.open) {
    await (await underlying.mint(seeder.address, SEED)).wait();
    await (await underlying.approve(CUSDT, SEED)).wait();
    await (await wrapper.wrap(seeder.address, SEED)).wait();
    const until = (await ethers.provider.getBlock("latest"))!.timestamp + 3600;
    await (await wrapper.setOperator(fogAddress, until)).wait();
    await (await fog.depositSeed(SEED)).wait();
    pending = await fog.pendingSeed();
  }

  await fhevm.initializeCLIApi();
  const proof = await fhevm.publicDecrypt([pending.got]);
  await (await fog.finalizeSeed(proof.abiEncodedClearValues, proof.decryptionProof)).wait();

  const float = await fog.houseFloat();
  console.log(`House float: ${float.toString()} (6 decimals)`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
