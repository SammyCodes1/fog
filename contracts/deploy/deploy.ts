import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

/// Official Sepolia confidential USDT mock. Public mint on the underlying ERC-20.
const SEPOLIA_CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const deployed = await deploy("Fog", {
    from: deployer,
    args: [SEPOLIA_CUSDT],
    log: true,
  });

  console.log(`Fog contract: ${deployed.address}`);
};
export default func;
func.id = "deploy_fog";
func.tags = ["Fog"];
func.skip = async (hre) => hre.network.name !== "sepolia";
