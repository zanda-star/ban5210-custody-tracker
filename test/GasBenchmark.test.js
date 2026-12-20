const { expect } = require("chai");
const { ethers } = require("hardhat");

const BOND = ethers.parseEther("0.01");
const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
const LOC = "Nagpur ICD, Gate 3";

/**
 * Measures the same two operations on the pre-optimisation baseline (CustodyTrackerV1)
 * and on the optimised contract, so the evaluation report can quote a before and after
 * figure taken from the same run.
 */
describe("Gas optimisation: baseline versus optimised", function () {
  const results = {};

  it("measures the baseline", async function () {
    const [admin, mfr, carrier] = await ethers.getSigners();
    const F = await ethers.getContractFactory("CustodyTrackerV1");
    const v1 = await F.deploy(admin.address);
    await v1.waitForDeployment();
    const dep = await ethers.provider.getTransactionReceipt(v1.deploymentTransaction().hash);
    results.v1Deploy = dep.gasUsed;

    await v1.connect(admin).grantRole(await v1.MANUFACTURER_ROLE(), mfr.address);
    await v1.connect(admin).grantRole(await v1.CARRIER_ROLE(), carrier.address);

    let r = await (await v1.connect(mfr).createConsignment(H("m"), H("h"), carrier.address, LOC)).wait();
    results.v1Create = r.gasUsed;
    r = await (await v1.connect(carrier).pickUp(1, LOC)).wait();
    results.v1PickUp = r.gasUsed;
  });

  it("measures the optimised contract", async function () {
    const [admin, mfr, carrier, , , , receiver] = await ethers.getSigners();
    const F = await ethers.getContractFactory("CustodyTracker");
    const v2 = await F.deploy(admin.address, admin.address, BOND);
    await v2.waitForDeployment();
    const dep = await ethers.provider.getTransactionReceipt(v2.deploymentTransaction().hash);
    results.v2Deploy = dep.gasUsed;

    await v2.connect(admin).grantRole(await v2.MANUFACTURER_ROLE(), mfr.address);
    await v2.connect(admin).grantRole(await v2.CARRIER_ROLE(), carrier.address);

    let r = await (
      await v2.connect(mfr).createConsignment(H("m"), H("h"), carrier.address, receiver.address)
    ).wait();
    results.v2Create = r.gasUsed;
    r = await (await v2.connect(carrier).pickUp(1, H(LOC), { value: BOND })).wait();
    results.v2PickUp = r.gasUsed;
  });

  it("reports the delta", async function () {
    const pct = (a, b) => (((Number(a) - Number(b)) / Number(a)) * 100).toFixed(1);
    const rows = [
      ["deployment", results.v1Deploy, results.v2Deploy],
      ["createConsignment", results.v1Create, results.v2Create],
      ["pickUp", results.v1PickUp, results.v2PickUp],
    ];
    console.log("\n    Operation            baseline      optimised     saving");
    for (const [name, a, b] of rows) {
      console.log(
        `    ${name.padEnd(20)} ${String(a).padStart(9)} ${String(b).padStart(13)} ${(pct(a, b) + "%").padStart(10)}`
      );
    }
    expect(results.v2Create).to.be.lessThan(results.v1Create);
    expect(results.v2PickUp).to.be.lessThan(results.v1PickUp);
  });
});
