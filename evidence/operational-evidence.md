# Operational evidence

Network: sepolia
Contract: 0x766DBF9725D6f4fa5e284B44791e592CbbD2207c
Generated: 2026-12-20T12:13:49.834Z

## Successful workflow executions (15)

| # | Operation | Actor role | Gas used | Tx hash |
|---|---|---|---|---|
| 1 | createConsignment (C1) | Manufacturer | 799300 | `0xc796b89fed963ed06a82dff1085cec45394b0940a6def35d0fcf19af81faed8e` |
| 2 | pickUp (C1) | Carrier | 57653 | `0x846cf08f21ad1a3f9c2e96ebd7a2314112baaf668d968a8ac5595b3a8f4a0848` |
| 3 | recordCheckpoint pass (C1) | Inspector | 51780 | `0xe75ff57bd3e73e1f0c95210805ae0d61c9545e43e5a83b52356e83d989a8784f` |
| 4 | resumeTransit (C1) | Carrier | 51384 | `0x9d6ab4a7f50023d8bdb08a19182e5f01c0f3e66f553b65b868e253ad6d8339ff` |
| 5 | confirmDelivery (C1) | Receiver | 166126 | `0x66cf9e9b1b46c93a8831d257e1f8b4ba9133a65fe355030648d26a3e8284a177` |
| 6 | withdrawBond (C1) | Carrier | 40570 | `0x309179b97c7038065d66f739eb2d9685bb08329087d63286e7e8505aaa3ff01f` |
| 7 | createConsignment (C2) | Manufacturer | 701380 | `0x7f402a96aa588b3c54e530a4f989e8211d009dc606c695691477d70bf4b4a345` |
| 8 | pickUp (C2) | Carrier | 57653 | `0x351bb9481716f2c57e406a2d1794a9577624d5f5d64f414a314af625f4e0c8c5` |
| 9 | recordCheckpoint fail (C2) | Inspector | 166499 | `0xf0db5316fe79114c30ca7e64dfb07d26ad3bf7b790a19daa7b7fca34eb5be5ab` |
| 10 | createConsignment (C3) | Manufacturer | 701380 | `0xc40f23fecb359220f7a8b46e95bacb5badab5a8d25ad735723074e1de90aaf72` |
| 11 | pickUp (C3) | Carrier | 57653 | `0xce0ee585c158933a5f9d61498eb5714409a487a30cde141933d865da64854df6` |
| 12 | raiseDispute (C3) | Receiver | 53145 | `0x95097fd827cf70aba5a3c990f86cf01e66808d51e807d9fbdb0072cc629ba187` |
| 13 | resolveDispute to Delivered (C3) | Admin | 163132 | `0x22f56b38a7c593b49e1a5f4745bc32264ca6324a4c74f724d2dbc8d704a7e5ca` |
| 14 | eraseHandlerReference (C3) | Admin | 26755 | `0xefe8b8d1c6086de0a437937b77d2a51c8dee56f6393253f5042b4454b2fcd354` |
| 15 | createConsignment (C4) | Manufacturer | 701380 | `0xd55478b3f7cc9a240f762e33641d79a74783690864423a5dd126c0dbcd33cfbb` |

## Deliberately induced failures (5)

| # | Case | Caller | Decoded revert |
|---|---|---|---|
| 1 | F1 role violation: outsider attempts pickUp | Unauthorised account | `AccessControlUnauthorizedAccount(0xf16Ff7F2AFf81Eb3818BbAa9ef1F0128a7B4ed34, 0xeb998ffefd22a823ed46d63e27357a1eefa908b6ba6804ac328694f77956b469)` |
| 2 | F2 invalid transition: deliver before pickup | Receiver | `InvalidTransition(1, 4)` |
| 3 | F3 incorrect bond: carrier underpays | Carrier | `IncorrectBond(199999999999999, 200000000000000)` |
| 4 | F4 assignment violation: role-holding but non-nominated receiver confirms | Receiver (not nominated) | `NotAssignedParty(4, 0xf16Ff7F2AFf81Eb3818BbAa9ef1F0128a7B4ed34)` |
| 5 | F5 insufficient gas: confirmDelivery with a 30,000 gas limit | Receiver | `transaction execution reverted (action="sendTransaction", data=null, reason=null, invocation=null, revert=null, transaction={ "data": "", "from": "0xFF1A73881a67ec95153337b79EF78b5908e8a9F8", "to": "0x766DBF9725D6f4fa5e284B44791e592CbbD2207c" }, receipt={ "_type": "TransactionReceipt", "blobGasPrice": null, "blobGasUsed": null, "blockHash": "0x286cbea4c6ab553e8685674ba64caa60e68d9e511cd014c2ff30cab9322bbd04", "blockNumber": 12376137, "contractAddress": null, "cumulativeGasUsed": "117731597", "from": "0xFF1A73881a67ec95153337b79EF78b5908e8a9F8", "gasPrice": "62797", "gasUsed": "30000", "hash": "0x6214c607f6bd8926728061f45113884cd562ef0dc9dcb0b8aa32e7373478c47c", "index": 124, "logs": [  ], "logsBloom": "0x00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000", "root": null, "status": 0, "to": "0x766DBF9725D6f4fa5e284B44791e592CbbD2207c" }, code=CALL_EXCEPTION, version=6.17.0)` |
