/**
 * Reproducible deployment script.
 * Reads every secret from the environment. No key is ever written to the repository.
 *   SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY, TREASURY_ADDRESS, BOND_AMOUNT_WEI
 * Usage: npx hardhat run scripts/deploy.js --network sepolia
 */
const { ethers, network, run } = require("hardhat");
const fs = require("fs");

async function main() {
  const [deployer] = await ethers.getSigners();
  const treasury = process.env.TREASURY_ADDRESS || deployer.address;
  const bond = process.env.BOND_AMOUNT_WEI || ethers.parseEther("0.01").toString();

  console.log(`network=${network.name} deployer=${deployer.address}`);
  console.log(`treasury=${treasury} bondWei=${bond}`);

  const F = await ethers.getContractFactory("CustodyTracker");
  const c = await F.deploy(deployer.address, treasury, bond);
  const tx = c.deploymentTransaction();
  await c.waitForDeployment();
  const addr = await c.getAddress();
  const rcpt = await ethers.provider.getTransactionReceipt(tx.hash);

  console.log(`address=${addr}`);
  console.log(`deployTxHash=${tx.hash}`);
  console.log(`deployGasUsed=${rcpt.gasUsed}`);
  console.log(`block=${rcpt.blockNumber}`);

  const out = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    address: addr,
    deployTxHash: tx.hash,
    deployGasUsed: rcpt.gasUsed.toString(),
    block: rcpt.blockNumber,
    admin: deployer.address,
    treasury,
    bondAmountWei: bond.toString(),
    constructorArgs: [deployer.address, treasury, bond.toString()],
    timestamp: new Date().toISOString(),
  };
  fs.mkdirSync("deployments", { recursive: true });
  fs.writeFileSync(`deployments/${network.name}.json`, JSON.stringify(out, null, 2));

  if (network.name === "sepolia" && process.env.ETHERSCAN_API_KEY) {
    console.log("waiting 5 confirmations before verification");
    await tx.wait(5);
    await run("verify:verify", { address: addr, constructorArguments: out.constructorArgs });
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
