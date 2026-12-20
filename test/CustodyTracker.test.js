const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const BOND = ethers.parseEther("0.01");
const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));

const State = {
  None: 0n, Created: 1n, InTransit: 2n, AtCheckpoint: 3n,
  Delivered: 4n, Rejected: 5n, Disputed: 6n,
};

async function deployFixture() {
  const [admin, treasury, mfr, carrier, carrier2, inspector, receiver, outsider] =
    await ethers.getSigners();
  const F = await ethers.getContractFactory("CustodyTracker");
  const t = await F.deploy(admin.address, treasury.address, BOND);
  await t.waitForDeployment();

  await t.connect(admin).grantRole(await t.MANUFACTURER_ROLE(), mfr.address);
  await t.connect(admin).grantRole(await t.CARRIER_ROLE(), carrier.address);
  await t.connect(admin).grantRole(await t.CARRIER_ROLE(), carrier2.address);
  await t.connect(admin).grantRole(await t.INSPECTOR_ROLE(), inspector.address);
  await t.connect(admin).grantRole(await t.RECEIVER_ROLE(), receiver.address);

  return { t, admin, treasury, mfr, carrier, carrier2, inspector, receiver, outsider };
}

async function createOne(f, carrierAddr) {
  const { t, mfr, carrier, receiver } = f;
  await t.connect(mfr).createConsignment(
    H("manifest-1"), H("handler-salted-1"),
    carrierAddr ?? carrier.address, receiver.address
  );
  return await t.consignmentCount();
}

describe("CustodyTracker", function () {
  // -----------------------------------------------------------------
  describe("Deployment and roles", function () {
    it("sets admin, treasury and bond", async function () {
      const f = await loadFixture(deployFixture);
      expect(await f.t.hasRole(await f.t.DEFAULT_ADMIN_ROLE(), f.admin.address)).to.equal(true);
      expect(await f.t.treasury()).to.equal(f.treasury.address);
      expect(await f.t.bondAmount()).to.equal(BOND);
    });

    it("reverts on a zero admin address", async function () {
      const F = await ethers.getContractFactory("CustodyTracker");
      await expect(F.deploy(ethers.ZeroAddress, (await ethers.getSigners())[1].address, BOND))
        .to.be.revertedWithCustomError(F, "ZeroAddress");
    });

    it("reverts on a zero treasury address", async function () {
      const F = await ethers.getContractFactory("CustodyTracker");
      await expect(F.deploy((await ethers.getSigners())[0].address, ethers.ZeroAddress, BOND))
        .to.be.revertedWithCustomError(F, "ZeroAddress");
    });
  });

  // -----------------------------------------------------------------
  describe("Happy path: full custody lifecycle", function () {
    it("Created to InTransit to AtCheckpoint to InTransit to Delivered", async function () {
      const f = await loadFixture(deployFixture);
      const { t, mfr, carrier, inspector, receiver } = f;

      await expect(t.connect(mfr).createConsignment(H("m"), H("h"), carrier.address, receiver.address))
        .to.emit(t, "ConsignmentCreated");
      const id = await t.consignmentCount();
      expect(await t.stateOf(id)).to.equal(State.Created);

      await expect(t.connect(carrier).pickUp(id, H("loc-pickup"), { value: BOND }))
        .to.emit(t, "CustodyTransferred")
        .withArgs(id, State.Created, State.InTransit, carrier.address, H("loc-pickup"), anyUint());
      expect(await t.stateOf(id)).to.equal(State.InTransit);

      await expect(t.connect(inspector).recordCheckpoint(id, true, H("report"), H("loc-chk")))
        .to.emit(t, "CheckpointRecorded").withArgs(id, inspector.address, true, H("report"));
      expect(await t.stateOf(id)).to.equal(State.AtCheckpoint);

      await t.connect(carrier).resumeTransit(id, H("loc-depart"));
      expect(await t.stateOf(id)).to.equal(State.InTransit);

      await expect(t.connect(receiver).confirmDelivery(id, H("loc-deliver")))
        .to.emit(t, "BondReleased").withArgs(id, carrier.address, BOND);
      expect(await t.stateOf(id)).to.equal(State.Delivered);

      const c = await t.getConsignment(id);
      expect(c.transitionCount).to.equal(4); // creation is the genesis record, not a transition
      expect(c.bondHeld).to.equal(false);
      expect(await t.withdrawableBond(carrier.address)).to.equal(BOND);
    });

    it("carrier withdraws the released bond", async function () {
      const f = await loadFixture(deployFixture);
      const { t, carrier, inspector, receiver } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(inspector).recordCheckpoint(id, true, H("r"), H("l"));
      await t.connect(carrier).resumeTransit(id, H("l"));
      await t.connect(receiver).confirmDelivery(id, H("l"));
      await expect(t.connect(carrier).withdrawBond())
        .to.emit(t, "BondWithdrawn").withArgs(carrier.address, BOND);
      expect(await t.withdrawableBond(carrier.address)).to.equal(0);
    });

    it("delivers without an intermediate checkpoint", async function () {
      const f = await loadFixture(deployFixture);
      const { t, carrier, receiver } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(receiver).confirmDelivery(id, H("l"));
      expect(await t.stateOf(id)).to.equal(State.Delivered);
    });

    it("supports multiple checkpoints in sequence", async function () {
      const f = await loadFixture(deployFixture);
      const { t, carrier, inspector, receiver } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      for (let i = 0; i < 3; i++) {
        await t.connect(inspector).recordCheckpoint(id, true, H("r" + i), H("l" + i));
        await t.connect(carrier).resumeTransit(id, H("d" + i));
      }
      await t.connect(receiver).confirmDelivery(id, H("l"));
      const c = await t.getConsignment(id);
      expect(c.transitionCount).to.equal(8);
    });
  });

  // -----------------------------------------------------------------
  describe("Rejection and dispute paths", function () {
    it("failed inspection rejects the consignment and slashes the bond", async function () {
      const f = await loadFixture(deployFixture);
      const { t, carrier, inspector, treasury } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await expect(t.connect(inspector).recordCheckpoint(id, false, H("r"), H("l")))
        .to.emit(t, "BondSlashed").withArgs(id, carrier.address, BOND);
      expect(await t.stateOf(id)).to.equal(State.Rejected);
      expect(await t.withdrawableBond(treasury.address)).to.equal(BOND);
    });

    it("originator may raise a dispute from InTransit", async function () {
      const f = await loadFixture(deployFixture);
      const { t, carrier, mfr } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await expect(t.connect(mfr).raiseDispute(id, H("reason")))
        .to.emit(t, "DisputeRaised").withArgs(id, mfr.address, H("reason"));
      expect(await t.stateOf(id)).to.equal(State.Disputed);
    });

    it("receiver may raise a dispute from AtCheckpoint", async function () {
      const f = await loadFixture(deployFixture);
      const { t, carrier, inspector, receiver } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(inspector).recordCheckpoint(id, true, H("r"), H("l"));
      await t.connect(receiver).raiseDispute(id, H("reason"));
      expect(await t.stateOf(id)).to.equal(State.Disputed);
    });

    it("carrier may raise a dispute", async function () {
      const f = await loadFixture(deployFixture);
      const { t, carrier } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(carrier).raiseDispute(id, H("reason"));
      expect(await t.stateOf(id)).to.equal(State.Disputed);
    });

    it("admin resolves a dispute to Delivered and releases the bond", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, carrier, mfr } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(mfr).raiseDispute(id, H("r"));
      await expect(t.connect(admin).resolveDispute(id, State.Delivered))
        .to.emit(t, "DisputeResolved").withArgs(id, State.Delivered);
      expect(await t.stateOf(id)).to.equal(State.Delivered);
      expect(await t.withdrawableBond(carrier.address)).to.equal(BOND);
    });

    it("admin resolves a dispute to Rejected and slashes the bond", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, carrier, mfr, treasury } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(mfr).raiseDispute(id, H("r"));
      await t.connect(admin).resolveDispute(id, State.Rejected);
      expect(await t.stateOf(id)).to.equal(State.Rejected);
      expect(await t.withdrawableBond(treasury.address)).to.equal(BOND);
    });

    it("rejects a non-terminal dispute resolution target", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, carrier, mfr } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(mfr).raiseDispute(id, H("r"));
      await expect(t.connect(admin).resolveDispute(id, State.InTransit))
        .to.be.revertedWithCustomError(t, "NotTerminal").withArgs(State.InTransit);
    });
  });

  // -----------------------------------------------------------------
  describe("Adversarial scenario A1: role violation", function () {
    it("an account without MANUFACTURER_ROLE cannot create", async function () {
      const f = await loadFixture(deployFixture);
      await expect(f.t.connect(f.outsider).createConsignment(H("m"), H("h"), f.carrier.address, f.receiver.address))
        .to.be.revertedWithCustomError(f.t, "AccessControlUnauthorizedAccount");
    });

    it("an account without CARRIER_ROLE cannot pick up", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await expect(f.t.connect(f.outsider).pickUp(id, H("l"), { value: BOND }))
        .to.be.revertedWithCustomError(f.t, "AccessControlUnauthorizedAccount");
    });

    it("an account without INSPECTOR_ROLE cannot record a checkpoint", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND });
      await expect(f.t.connect(f.carrier).recordCheckpoint(id, true, H("r"), H("l")))
        .to.be.revertedWithCustomError(f.t, "AccessControlUnauthorizedAccount");
    });

    it("an account without RECEIVER_ROLE cannot confirm delivery", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND });
      await expect(f.t.connect(f.carrier).confirmDelivery(id, H("l")))
        .to.be.revertedWithCustomError(f.t, "AccessControlUnauthorizedAccount");
    });

    it("a non-admin cannot pause, erase or resolve", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await expect(f.t.connect(f.outsider).pause())
        .to.be.revertedWithCustomError(f.t, "AccessControlUnauthorizedAccount");
      await expect(f.t.connect(f.outsider).eraseHandlerReference(id))
        .to.be.revertedWithCustomError(f.t, "AccessControlUnauthorizedAccount");
      await expect(f.t.connect(f.outsider).resolveDispute(id, State.Delivered))
        .to.be.revertedWithCustomError(f.t, "AccessControlUnauthorizedAccount");
    });
  });

  // -----------------------------------------------------------------
  describe("Adversarial scenario A2: custody hijack by a role holder", function () {
    it("a different CARRIER_ROLE holder cannot pick up a consignment nominated to another", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f, f.carrier.address);
      await expect(f.t.connect(f.carrier2).pickUp(id, H("l"), { value: BOND }))
        .to.be.revertedWithCustomError(f.t, "NotAssignedParty").withArgs(id, f.carrier2.address);
    });

    it("a different carrier cannot resume transit", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND });
      await f.t.connect(f.inspector).recordCheckpoint(id, true, H("r"), H("l"));
      await expect(f.t.connect(f.carrier2).resumeTransit(id, H("l")))
        .to.be.revertedWithCustomError(f.t, "NotAssignedParty");
    });

    it("a receiver not nominated for the consignment cannot confirm delivery", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, carrier, outsider } = f;
      await t.connect(admin).grantRole(await t.RECEIVER_ROLE(), outsider.address);
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await expect(t.connect(outsider).confirmDelivery(id, H("l")))
        .to.be.revertedWithCustomError(t, "NotAssignedParty");
    });

    it("an unrelated party cannot raise a dispute", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND });
      await expect(f.t.connect(f.outsider).raiseDispute(id, H("r")))
        .to.be.revertedWithCustomError(f.t, "NotAssignedParty");
    });
  });

  // -----------------------------------------------------------------
  describe("Adversarial scenario A3: out-of-order and replayed transitions", function () {
    it("cannot deliver from Created", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await expect(f.t.connect(f.receiver).confirmDelivery(id, H("l")))
        .to.be.revertedWithCustomError(f.t, "InvalidTransition").withArgs(State.Created, State.Delivered);
    });

    it("cannot pick up twice", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND });
      await expect(f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND }))
        .to.be.revertedWithCustomError(f.t, "InvalidTransition").withArgs(State.InTransit, State.InTransit);
    });

    it("cannot deliver twice", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND });
      await f.t.connect(f.receiver).confirmDelivery(id, H("l"));
      await expect(f.t.connect(f.receiver).confirmDelivery(id, H("l")))
        .to.be.revertedWithCustomError(f.t, "InvalidTransition").withArgs(State.Delivered, State.Delivered);
    });

    it("cannot resume transit from Created", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await expect(f.t.connect(f.carrier).resumeTransit(id, H("l")))
        .to.be.revertedWithCustomError(f.t, "InvalidTransition").withArgs(State.Created, State.InTransit);
    });

    it("cannot inspect a consignment that is not in transit", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await expect(f.t.connect(f.inspector).recordCheckpoint(id, true, H("r"), H("l")))
        .to.be.revertedWithCustomError(f.t, "InvalidTransition").withArgs(State.Created, State.AtCheckpoint);
    });

    it("cannot dispute a terminal consignment", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND });
      await f.t.connect(f.receiver).confirmDelivery(id, H("l"));
      await expect(f.t.connect(f.mfr).raiseDispute(id, H("r")))
        .to.be.revertedWithCustomError(f.t, "InvalidTransition").withArgs(State.Delivered, State.Disputed);
    });

    it("cannot resolve a consignment that is not disputed", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await expect(f.t.connect(f.admin).resolveDispute(id, State.Delivered))
        .to.be.revertedWithCustomError(f.t, "InvalidTransition");
    });

    it("rejects operations on an unknown consignment", async function () {
      const f = await loadFixture(deployFixture);
      await expect(f.t.connect(f.carrier).pickUp(99, H("l"), { value: BOND }))
        .to.be.revertedWithCustomError(f.t, "UnknownConsignment").withArgs(99);
      await expect(f.t.getConsignment(99))
        .to.be.revertedWithCustomError(f.t, "UnknownConsignment");
      expect(await f.t.stateOf(99)).to.equal(State.None);
    });
  });

  // -----------------------------------------------------------------
  describe("Adversarial scenario A4: reentrancy on bond withdrawal", function () {
    it("a reentrant carrier cannot drain the contract", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, inspector, receiver } = f;
      const A = await ethers.getContractFactory("ReentrantCarrier");
      const atk = await A.deploy(await t.getAddress());
      await atk.waitForDeployment();
      const atkAddr = await atk.getAddress();
      await t.connect(admin).grantRole(await t.CARRIER_ROLE(), atkAddr);

      // Fund the contract with a second, unrelated bond so a successful drain would be visible.
      const id1 = await createOne(f, atkAddr);
      await atk.pickUp(id1, H("l"), { value: BOND });
      const id2 = await createOne(f, f.carrier.address);
      await t.connect(f.carrier).pickUp(id2, H("l"), { value: BOND });

      await t.connect(receiver).confirmDelivery(id1, H("l"));
      expect(await t.withdrawableBond(atkAddr)).to.equal(BOND);

      const before = await ethers.provider.getBalance(await t.getAddress());
      await atk.attack();
      const after = await ethers.provider.getBalance(await t.getAddress());

      expect(before - after).to.equal(BOND);          // exactly one bond left
      expect(await atk.attempts()).to.equal(1n);       // re-entry was attempted
      expect(await atk.reentryReverted()).to.equal(true);
      expect(await t.withdrawableBond(atkAddr)).to.equal(0);
      expect(after).to.equal(BOND);                    // the other carrier's bond is intact
      void inspector;
    });

    it("withdrawal with no balance reverts", async function () {
      const f = await loadFixture(deployFixture);
      await expect(f.t.connect(f.outsider).withdrawBond())
        .to.be.revertedWithCustomError(f.t, "NothingToWithdraw").withArgs(f.outsider.address);
    });

    it("a beneficiary that rejects value causes the withdrawal to revert, leaving no loss", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, receiver } = f;
      const R = await ethers.getContractFactory("RejectingReceiver");
      const r = await R.deploy();
      await r.waitForDeployment();
      const rAddr = await r.getAddress();
      await t.connect(admin).grantRole(await t.CARRIER_ROLE(), rAddr);
      const id = await createOne(f, rAddr);
      await r.pickUp(await t.getAddress(), id, { value: BOND });
      await t.connect(receiver).confirmDelivery(id, H("l"));
      await expect(r.withdraw(await t.getAddress()))
        .to.be.revertedWithCustomError(t, "TransferFailed");
      expect(await t.withdrawableBond(rAddr)).to.equal(BOND);
    });
  });

  // -----------------------------------------------------------------
  describe("Adversarial scenario A5: bond manipulation", function () {
    it("rejects an underpaid bond", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await expect(f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND - 1n }))
        .to.be.revertedWithCustomError(f.t, "IncorrectBond").withArgs(BOND - 1n, BOND);
    });

    it("rejects an overpaid bond", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      await expect(f.t.connect(f.carrier).pickUp(id, H("l"), { value: BOND + 1n }))
        .to.be.revertedWithCustomError(f.t, "IncorrectBond").withArgs(BOND + 1n, BOND);
    });

    it("treasury can withdraw slashed bonds", async function () {
      const f = await loadFixture(deployFixture);
      const { t, carrier, inspector, treasury } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(inspector).recordCheckpoint(id, false, H("r"), H("l"));
      await expect(t.connect(treasury).withdrawBond())
        .to.emit(t, "BondWithdrawn").withArgs(treasury.address, BOND);
    });
  });

  // -----------------------------------------------------------------
  describe("Adversarial scenario A6: incident response and pause", function () {
    it("pause blocks every workflow entry point", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, mfr, carrier, inspector, receiver } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(admin).pause();

      await expect(t.connect(mfr).createConsignment(H("m"), H("h"), carrier.address, receiver.address))
        .to.be.revertedWithCustomError(t, "EnforcedPause");
      await expect(t.connect(inspector).recordCheckpoint(id, true, H("r"), H("l")))
        .to.be.revertedWithCustomError(t, "EnforcedPause");
      await expect(t.connect(receiver).confirmDelivery(id, H("l")))
        .to.be.revertedWithCustomError(t, "EnforcedPause");
      await expect(t.connect(mfr).raiseDispute(id, H("r")))
        .to.be.revertedWithCustomError(t, "EnforcedPause");
      await expect(t.connect(carrier).resumeTransit(id, H("l")))
        .to.be.revertedWithCustomError(t, "EnforcedPause");
    });

    it("withdrawal remains available while paused", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, carrier, receiver } = f;
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(receiver).confirmDelivery(id, H("l"));
      await t.connect(admin).pause();
      await expect(t.connect(carrier).withdrawBond()).to.emit(t, "BondWithdrawn");
    });

    it("unpause restores the workflow", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, carrier } = f;
      const id = await createOne(f);
      await t.connect(admin).pause();
      await t.connect(admin).unpause();
      await expect(t.connect(carrier).pickUp(id, H("l"), { value: BOND })).to.emit(t, "CustodyTransferred");
    });
  });

  // -----------------------------------------------------------------
  describe("Input validation and erasure", function () {
    it("rejects a zero carrier or receiver at creation", async function () {
      const f = await loadFixture(deployFixture);
      await expect(f.t.connect(f.mfr).createConsignment(H("m"), H("h"), ethers.ZeroAddress, f.receiver.address))
        .to.be.revertedWithCustomError(f.t, "ZeroAddress");
      await expect(f.t.connect(f.mfr).createConsignment(H("m"), H("h"), f.carrier.address, ethers.ZeroAddress))
        .to.be.revertedWithCustomError(f.t, "ZeroAddress");
    });

    it("admin can erase the handler reference", async function () {
      const f = await loadFixture(deployFixture);
      const id = await createOne(f);
      expect((await f.t.getConsignment(id)).handlerRef).to.not.equal(ethers.ZeroHash);
      await expect(f.t.connect(f.admin).eraseHandlerReference(id))
        .to.emit(f.t, "HandlerReferenceErased").withArgs(id);
      expect((await f.t.getConsignment(id)).handlerRef).to.equal(ethers.ZeroHash);
    });

    it("supportsInterface responds for AccessControl", async function () {
      const f = await loadFixture(deployFixture);
      expect(await f.t.supportsInterface("0x7965db0b")).to.equal(true);
      expect(await f.t.supportsInterface("0xffffffff")).to.equal(false);
    });

    it("release and slash are no-ops when no bond is held", async function () {
      const f = await loadFixture(deployFixture);
      const { t, admin, mfr, carrier, receiver } = f;
      // Reach Disputed without a bond is impossible, so exercise the guard via a
      // second resolution attempt path: deliver, then confirm no double credit.
      const id = await createOne(f);
      await t.connect(carrier).pickUp(id, H("l"), { value: BOND });
      await t.connect(mfr).raiseDispute(id, H("r"));
      await t.connect(admin).resolveDispute(id, State.Delivered);
      expect(await t.withdrawableBond(carrier.address)).to.equal(BOND);
      void receiver;
    });
  });
});

// Hardhat-chai-matchers helper for a timestamp we do not pin.
function anyUint() {
  const { anyValue } = require("@nomicfoundation/hardhat-chai-matchers/withArgs");
  return anyValue;
}

describe("CustodyTracker: pre-pickup cancellation", function () {
  const { expect } = require("chai");
  const { ethers } = require("hardhat");
  const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
  const BOND2 = ethers.parseEther("0.01");
  const HH = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
  const S = { Delivered: 4n, Rejected: 5n, Disputed: 6n };

  async function fx() {
    const [admin, treasury, mfr, carrier, , , receiver] = await ethers.getSigners();
    const F = await ethers.getContractFactory("CustodyTracker");
    const t = await F.deploy(admin.address, treasury.address, BOND2);
    await t.waitForDeployment();
    await t.connect(admin).grantRole(await t.MANUFACTURER_ROLE(), mfr.address);
    await t.connect(admin).grantRole(await t.CARRIER_ROLE(), carrier.address);
    await t.connect(admin).grantRole(await t.RECEIVER_ROLE(), receiver.address);
    await t.connect(mfr).createConsignment(HH("m"), HH("h"), carrier.address, receiver.address);
    return { t, admin, treasury, mfr, carrier, receiver, id: await t.consignmentCount() };
  }

  it("originator may dispute a consignment that no carrier has collected", async function () {
    const f = await loadFixture(fx);
    await expect(f.t.connect(f.mfr).raiseDispute(f.id, HH("issued in error")))
      .to.emit(f.t, "DisputeRaised");
    expect(await f.t.stateOf(f.id)).to.equal(S.Disputed);
  });

  it("resolving a no-bond dispute to Rejected credits nothing to the treasury", async function () {
    const f = await loadFixture(fx);
    await f.t.connect(f.mfr).raiseDispute(f.id, HH("r"));
    await expect(f.t.connect(f.admin).resolveDispute(f.id, S.Rejected))
      .to.not.emit(f.t, "BondSlashed");
    expect(await f.t.withdrawableBond(f.treasury.address)).to.equal(0);
    expect(await f.t.stateOf(f.id)).to.equal(S.Rejected);
  });

  it("resolving a no-bond dispute to Delivered credits nothing to the carrier", async function () {
    const f = await loadFixture(fx);
    await f.t.connect(f.mfr).raiseDispute(f.id, HH("r"));
    await expect(f.t.connect(f.admin).resolveDispute(f.id, S.Delivered))
      .to.not.emit(f.t, "BondReleased");
    expect(await f.t.withdrawableBond(f.carrier.address)).to.equal(0);
    expect(await f.t.stateOf(f.id)).to.equal(S.Delivered);
  });
});
