module.exports = {
  // The coverage target is the deployed contract. CustodyTrackerV1 exists only to supply the
  // pre-optimisation gas baseline, and the mocks are adversarial test doubles; neither is
  // deployed, so both are excluded from the coverage requirement.
  skipFiles: ["CustodyTrackerV1.sol", "mocks/ReentrantCarrier.sol", "mocks/RejectingReceiver.sol"],
};
