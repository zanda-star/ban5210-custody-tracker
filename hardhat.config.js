require("@nomicfoundation/hardhat-toolbox");
require("solidity-coverage");
require("dotenv").config();
const path = require("path");
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

// The sandbox used for this build has no route to binaries.soliditylang.org, so the
// compiler is resolved from the locally installed solc npm package (0.8.24) instead of
// being downloaded. Behaviour is identical: same version, same commit hash.
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, hre, runSuper) => {
  if (args.solcVersion === "0.8.24") {
    return {
      compilerPath: path.join(__dirname, "node_modules", "solc", "soljson.js"),
      isSolcJs: true,
      version: args.solcVersion,
      longVersion: "0.8.24+commit.e11b9ed9",
    };
  }
  return runSuper();
});

const { SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY, DEPLOYER_MNEMONIC, ETHERSCAN_API_KEY } = process.env;

// The evidence script needs seven distinct actors. Supplying a BIP-39 mnemonic derives all
// seven from one seed, so only the first account has to be funded from a faucet; the script
// tops up the rest. A single DEPLOYER_PRIVATE_KEY still works for deployment alone.
const sepoliaAccounts = DEPLOYER_MNEMONIC
  ? { mnemonic: DEPLOYER_MNEMONIC, count: 10 }
  : DEPLOYER_PRIVATE_KEY
  ? [DEPLOYER_PRIVATE_KEY]
  : [];

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "cancun",
    },
  },
  networks: {
    hardhat: { chainId: 31337 },
    sepolia: {
      url: SEPOLIA_RPC_URL || "",
      accounts: sepoliaAccounts,
      chainId: 11155111,
    },
  },
  etherscan: { apiKey: ETHERSCAN_API_KEY || "" },
  gasReporter: {
    enabled: true,
    currency: "USD",
    outputFile: process.env.GAS_OUT || undefined,
    noColors: true,
  },
};
