
---

## Attribution of External Code, Patterns and Sources

In accordance with the Academic Integrity requirement of this paper, every external code pattern, library and source used in the submitted artefact is identified below. No unaudited third-party contract code was copied.

**Libraries incorporated by import, unmodified.**

| Component | Source | Version | Licence | Where used | Justification |
|---|---|---|---|---|---|
| `AccessControl` | OpenZeppelin Contracts | 5.6.1 | MIT | Role definition and enforcement in `CustodyTracker` | A widely reviewed implementation of role-based access control. Writing a bespoke equivalent would add risk without adding function. |
| `Pausable` | OpenZeppelin Contracts | 5.6.1 | MIT | `whenNotPaused` on all workflow entry points | Standard circuit breaker for incident response. |
| `ReentrancyGuard` | OpenZeppelin Contracts | 5.6.1 | MIT | `nonReentrant` on `withdrawBond` | Defence in depth alongside the pull-payment and checks-effects-interactions controls. |

**Patterns adopted, implemented by me.**

| Pattern | Source of the pattern | Implementation |
|---|---|---|
| Withdrawal, or pull payment | Solidity documentation, "Common Patterns"; discussed in Antonopoulos and Wood (2018) | `withdrawableBond` mapping with `withdrawBond`; written for this project |
| Checks-effects-interactions ordering | Solidity security considerations; taxonomy in Atzei, Bartoletti and Cimoli (2017) | Applied explicitly in `withdrawBond` |
| Crypto-shredding, that is, erasure by destruction of a key or salt | General information-security practice; applied here to the Section 12 problem under the Digital Personal Data Protection Act, 2023 | `handlerRef` as a salted digest, with `eraseHandlerReference`; design original to this submission |
| Storage slot packing | EVM gas schedule under EIP-2200 and EIP-2929 | `Consignment` struct layout; design original to this submission |

**Original to this submission.** The six-state workflow and its transition rules; the conjunctive role-plus-nomination authorisation model; the carrier bond, slashing and release logic; the dispute and pre-collection cancellation paths; all eight custom errors; the complete test suite including the `ReentrantCarrier` and `RejectingReceiver` adversarial doubles; the deployment and evidence-generation scripts; and the `CustodyTrackerV1` gas baseline.

**Tooling.** Hardhat 2.30.0 with `@nomicfoundation/hardhat-toolbox`; `solidity-coverage` 0.8.17; `hardhat-gas-reporter` 1.0.10; solc 0.8.24, commit `e11b9ed9`; Slither 0.11.6.

---

## References

Antonopoulos, A. M. and Wood, G. (2018) *Mastering Ethereum: Building Smart Contracts and DApps*. Sebastopol, CA: O'Reilly Media.

Atzei, N., Bartoletti, M. and Cimoli, T. (2017) 'A survey of attacks on Ethereum smart contracts (SoK)', in *Proceedings of the 6th International Conference on Principles of Security and Trust (POST 2017)*. Berlin: Springer, pp. 164-186.

Buterin, V. (2014) *Ethereum: A Next-Generation Smart Contract and Decentralized Application Platform*. White paper.

Buterin, V. and Swende, M. (2020) *EIP-2929: Gas cost increases for state access opcodes*. Ethereum Improvement Proposals, no. 2929. Available at: https://eips.ethereum.org/EIPS/eip-2929 (Accessed: 20 December 2026).

Feist, J., Grieco, G. and Groce, A. (2019) 'Slither: A static analysis framework for smart contracts', in *Proceedings of the 2nd International Workshop on Emerging Trends in Software Engineering for Blockchain (WETSEB 2019)*. Piscataway, NJ: IEEE, pp. 8-15.

Government of India (2023) *The Digital Personal Data Protection Act, 2023*. New Delhi: Ministry of Electronics and Information Technology.

Indian Computer Emergency Response Team (CERT-In) (2022) *Directions under sub-section (6) of section 70B of the Information Technology Act, 2000 relating to information security practices, procedure, prevention, response and reporting of cyber incidents*. New Delhi: CERT-In.

National Institute of Standards and Technology (2024) *The NIST Cybersecurity Framework (CSF) 2.0*. NIST CSWP 29. Gaithersburg, MD: NIST.

OpenZeppelin (2025) *OpenZeppelin Contracts, version 5.6.1*. MIT licence. Available at: https://github.com/OpenZeppelin/openzeppelin-contracts (Accessed: 20 December 2026).

Solidity (2024) *Solidity documentation: Common Patterns and Security Considerations*, version 0.8.24. Available at: https://docs.soliditylang.org (Accessed: 20 December 2026).

Tang, W. (2019) *EIP-2200: Structured Definitions for Net Gas Metering*. Ethereum Improvement Proposals, no. 2200. Available at: https://eips.ethereum.org/EIPS/eip-2200 (Accessed: 20 December 2026).

Wüst, K. and Gervais, A. (2018) 'Do you need a blockchain?', in *Crypto Valley Conference on Blockchain Technology (CVCBT 2018)*. Piscataway, NJ: IEEE, pp. 45-54.
