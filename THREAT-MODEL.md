# Threat model

FOG is a Sepolia demo. It is not audited. The house is a plaintext ledger over a confidential token balance, sized for a public entry.

## What stays encrypted

| Value | Who can read it during play | When it opens |
| --- | --- | --- |
| Mine coefficients `a` and `b` | The contract, via `FHE.allowThis`. Not the player. | `makePubliclyDecryptable` on cash-out or bust |
| Hit bit for the current step | Anyone, after the step transaction | Immediately, so the raid can continue |
| Amount that actually transferred | Anyone, after `fund` or `depositSeed` | Immediately, so a short transfer can be refunded |

The twenty mine cells are not stored. They are `(a * i + b) & 63` for `i` in 0..19, computed inside the step transaction. `a` is `FHE.or(FHE.randEuint8(), 1)`, so it is odd, and those twenty indices are distinct modulo 64.

A player cannot user-decrypt the map. The handles are not passed to `FHE.allow` for the player address.

## What is public on purpose

The entry is 10 cUSDT and the cash-out table is a public function. Stake size does not need to be secret: the game ends if the map is public, because every safe cell is then obvious. Publishing the stake lets the contract reserve 62 cUSDT, the 6.20× worst case, before it deals.

The path of accepted cells is public. Spectators can see where you stepped. They cannot see the mines until the raid is over, so they cannot tell you the next safe cell.

## Fairness

`FHE.randEuint8` runs in the funding-finalized transaction. The player does not supply the randomness.

Each step stores one `ebool` and marks it publicly decryptable. `finalizeStep` calls `FHE.checkSignatures` on that handle. A forged proof reverts. The same check gates `finalizeFund` and `finalizeSeed`.

After the raid, `a` and `b` are publicly decryptable. Recompute the twenty cells and compare them to the stored path. A bust cell is `pendingCell` and must be one of those mines. A cashed path must contain none of them.

Anyone can submit a pending proof. A closed browser does not freeze the hit bit.

## Money

ERC-7984 transfers the full amount or zero. `finalizeFund` starts the raid only when the decrypted transfer is exactly 10 cUSDT, the house float covers another 62 cUSDT of reserve, and fewer than three raids are open. Anything else is sent back and the map is never dealt.

`houseFloat` increases when a seed or an entry is proven, and decreases by the payout. In-flight entries sit in the token balance before they are credited, so a payout capped by `houseFloat` does not spend them.

## Operator window

`setOperator` lets Fog move the wallet's entire cUSDT balance until the timestamp you pass. The app sets that timestamp one hour ahead and says so on the screen. Use a demo wallet. Call `setOperator` again with a timestamp in the past to expire it early.

## Out of scope

The deployer key can seed and can also play. There is no owner function that reads or replaces mines. `FogHarness.debugUnseal` exists only in the test contract and is not deployed to Sepolia.

A relayer that lies about a public decryption still cannot settle the raid: the contract checks the KMS signatures on-chain.
