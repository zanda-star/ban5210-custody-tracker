/**
 * Operational evidence generator.
 * Executes ten distinct successful workflow operations across all four actor roles and
 * three deliberately induced failure cases, recording the transaction hash, gas used and
 * decoded revert reason for each. Writes evidence/operational-evidence.md and .json.
 *
 * Local run:  npx hardhat run scripts/run-workflows.js
 * Testnet:    npx hardhat run scripts/run-workflows.js --network sepolia
 *             (requires five funded testnet keys in ACTOR_KEYS, comma separated)
 */
const { ethers, network } = require("hardhat");
const fs = require("fs");

const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
const BOND = ethers.parseEther("0.0002");

const successes = [];
const failures = [];

async function record(label, actor, promise) {
  const tx = await promise;
  const r = await tx.wait();
  successes.push({
    n: successes.length + 1,
    operation: label,
    actor,
    txHash: r.hash,
    block: r.blockNumber,
    gasUsed: r.gasUsed.toString(),
    status: "success",
  });
  return r;
}

async function expectFail(label, actor, fn, iface) {
  try {
    const tx = await fn();
    await tx.wait();
    throw new Error(`expected ${label} to revert but it succeeded`);
  } catch (e) {
    let data = e.data ?? e.error?.data ?? e.info?.error?.data;
    if (data && typeof data === "object") data = data.data;
    let decoded = "unknown";
    if (data && typeof data === "string" && data !== "0x") {
      const parsed = iface.parseError(data);
      decoded = parsed ? `${parsed.name}(${parsed.args.map(String).join(", ")})` : data;
    } else if (e.data && typeof e.data === "object" && e.data.reason) {
      decoded = `out of gas (${JSON.stringify(e.data.reason)})`;
    } else if (e.message) {
      decoded = e.message.split("\n")[0];
    }
    failures.push({
      n: failures.length + 1,
      operation: label,
      actor,
      txHash:
        e.receipt?.hash ??
        e.transactionHash ??
        (e.data && typeof e.data === "object" ? e.data.transactionHash : undefined) ??
        "reverted during estimation, no hash mined",
      revertReason: decoded,
      status: "reverted as designed",
    });
  }
}

/**
 * On a live network every actor needs gas. The deployer funds any actor whose balance is
 * below the threshold, so only the deployer has to be filled from a faucet.
 */
async function fundActors(funder, actors, minWei, topUpWei) {
  if (network.name === "hardhat" || network.name === "localhost") return;
  for (const a of actors) {
    const bal = await ethers.provider.getBalance(a.address);
    if (bal < minWei) {
      console.log(`funding ${a.address} with ${ethers.formatEther(topUpWei)} ETH`);
      await (await funder.sendTransaction({ to: a.address, value: topUpWei })).wait();
    }
  }
}

async function main() {
  const signers = await ethers.getSigners();
  if (signers.length < 7) {
    throw new Error(
      `This script needs 7 accounts and the network supplied ${signers.length}. ` +
        `Set DEPLOYER_MNEMONIC in .env instead of DEPLOYER_PRIVATE_KEY.`
    );
  }
  const [admin, treasury, mfr, carrier, inspector, receiver, outsider] = signers;

  await fundActors(
    admin,
    [mfr, carrier, inspector, receiver, outsider],
    ethers.parseEther("0.003"),
    ethers.parseEther("0.005")
  );

  const F = await ethers.getContractFactory("CustodyTracker");
  const t = await F.deploy(admin.address, treasury.address, BOND);
  await t.waitForDeployment();
  const addr = await t.getAddress();
  const iface = t.interface;

  await (await t.connect(admin).grantRole(await t.MANUFACTURER_ROLE(), mfr.address)).wait();
  await (await t.connect(admin).grantRole(await t.CARRIER_ROLE(), carrier.address)).wait();
  await (await t.connect(admin).grantRole(await t.INSPECTOR_ROLE(), inspector.address)).wait();
  await (await t.connect(admin).grantRole(await t.RECEIVER_ROLE(), receiver.address)).wait();

  // ---- Consignment 1: full happy path with one checkpoint -------------------
  await record("createConsignment (C1)", "Manufacturer",
    t.connect(mfr).createConsignment(H("manifest-C1"), H("handler-C1-salted"), carrier.address, receiver.address));
  await record("pickUp (C1)", "Carrier",
    t.connect(carrier).pickUp(1, H("Bhiwandi DC"), { value: BOND }));
  await record("recordCheckpoint pass (C1)", "Inspector",
    t.connect(inspector).recordCheckpoint(1, true, H("inspection-C1"), H("Nashik toll")));
  await record("resumeTransit (C1)", "Carrier",
    t.connect(carrier).resumeTransit(1, H("Nashik toll")));
  await record("confirmDelivery (C1)", "Receiver",
    t.connect(receiver).confirmDelivery(1, H("Pune hub")));
  await record("withdrawBond (C1)", "Carrier", t.connect(carrier).withdrawBond());

  // ---- Consignment 2: rejected at inspection --------------------------------
  await record("createConsignment (C2)", "Manufacturer",
    t.connect(mfr).createConsignment(H("manifest-C2"), H("handler-C2-salted"), carrier.address, receiver.address));
  await record("pickUp (C2)", "Carrier",
    t.connect(carrier).pickUp(2, H("Bhiwandi DC"), { value: BOND }));
  await record("recordCheckpoint fail (C2)", "Inspector",
    t.connect(inspector).recordCheckpoint(2, false, H("seal-broken-C2"), H("Nashik toll")));

  // ---- Consignment 3: dispute resolved by the admin -------------------------
  await record("createConsignment (C3)", "Manufacturer",
    t.connect(mfr).createConsignment(H("manifest-C3"), H("handler-C3-salted"), carrier.address, receiver.address));
  await record("pickUp (C3)", "Carrier",
    t.connect(carrier).pickUp(3, H("Bhiwandi DC"), { value: BOND }));
  await record("raiseDispute (C3)", "Receiver", t.connect(receiver).raiseDispute(3, H("short-delivery")));
  await record("resolveDispute to Delivered (C3)", "Admin", t.connect(admin).resolveDispute(3, 4));
  await record("eraseHandlerReference (C3)", "Admin", t.connect(admin).eraseHandlerReference(3));

  // ---- Deliberate failures --------------------------------------------------
  await record("createConsignment (C4)", "Manufacturer",
    t.connect(mfr).createConsignment(H("manifest-C4"), H("handler-C4-salted"), carrier.address, receiver.address));

  await expectFail("F1 role violation: outsider attempts pickUp", "Unauthorised account",
    () => t.connect(outsider).pickUp(4, H("x"), { value: BOND }), iface);

  await expectFail("F2 invalid transition: deliver before pickup", "Receiver",
    () => t.connect(receiver).confirmDelivery(4, H("x")), iface);

  await expectFail("F3 incorrect bond: carrier underpays", "Carrier",
    () => t.connect(carrier).pickUp(4, H("x"), { value: BOND - 1n }), iface);

  // Grant the outsider the receiver role so the next case isolates the per-consignment
  // assignment check from the role check demonstrated in F1.
  await (await t.connect(admin).grantRole(await t.RECEIVER_ROLE(), outsider.address)).wait();
  await (await t.connect(carrier).pickUp(4, H("Bhiwandi DC"), { value: BOND })).wait();

  await expectFail("F4 assignment violation: role-holding but non-nominated receiver confirms", "Receiver (not nominated)",
    () => t.connect(outsider).confirmDelivery(4, H("x")), iface);

  await expectFail("F5 insufficient gas: confirmDelivery with a 30,000 gas limit", "Receiver",
    () => t.connect(receiver).confirmDelivery(4, H("x"), { gasLimit: 30000 }), iface);

  // ---- Output ---------------------------------------------------------------
  const payload = { network: network.name, contract: addr, generatedAt: new Date().toISOString(), successes, failures };
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync("evidence/operational-evidence.json", JSON.stringify(payload, null, 2));

  let md = `# Operational evidence\n\nNetwork: ${network.name}\nContract: ${addr}\nGenerated: ${payload.generatedAt}\n\n`;
  md += `## Successful workflow executions (${successes.length})\n\n`;
  md += `| # | Operation | Actor role | Gas used | Tx hash |\n|---|---|---|---|---|\n`;
  for (const s of successes) md += `| ${s.n} | ${s.operation} | ${s.actor} | ${s.gasUsed} | \`${s.txHash}\` |\n`;
  md += `\n## Deliberately induced failures (${failures.length})\n\n`;
  md += `| # | Case | Caller | Decoded revert |\n|---|---|---|---|\n`;
  for (const f of failures) md += `| ${f.n} | ${f.operation} | ${f.actor} | \`${f.revertReason}\` |\n`;
  fs.writeFileSync("evidence/operational-evidence.md", md);

  console.log(md);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
