# FOG

A sealed mine chart on Ethereum Sepolia. The Zama Protocol deals 20 hidden mines on an 8×8 grid. You step, or you take the payout. A hit pays nothing. The map stays encrypted until the raid ends, then anyone can replay it.

This is a game for [Zama Developer Program Mainnet Season 5](https://www.zama.org/post/zama-developer-program-mainnet-season-5-confidential-gaming). The entry and the payout are public 10 cUSDT units so the house can reserve the worst case. The secret that matters is the map. A public map makes the cash-out decision trivial.

## Odds

Twenty distinct cells come from `cell(i) = (a * i + b) & 63`, with `a` forced odd. That map is a permutation, so the twenty mines do not collide.

| Depth already banked | Chance of reaching it | Cash-out |
| --- | --- | --- |
| 1 | 44/64 | 1.30× (13 cUSDT) |
| 2 | about 0.47 | 1.80× (18 cUSDT) |
| 3 | about 0.32 | 2.70× (27 cUSDT) |
| 4 | about 0.21 | 4.00× (40 cUSDT) |
| 5 | about 0.14 | 6.20× (62 cUSDT) |

Every stop is below 1× expected value. The entry is 10 cUSDT (6 decimals: `10000000`).

## Contracts

`contracts/contracts/Fog.sol` is the game. Tests run against a local `FogToken`. Sepolia uses the official mock cUSDT:

- cUSDT mock `0x4E7B06D78965594eB5EF5414c357ca21E1554491`
- underlying mock USDT `0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0`

`FogHarness` can unseal early. It is for tests. The deploy script does not deploy it.

```powershell
cd contracts
npm test
```

Nine Hardhat tests pass on the FHEVM mock, including a full cash-out, a bust, a short entry, a house that cannot cover 62 cUSDT, and a rejected decryption proof.

## Sepolia

Fog is deployed at [`0x65c98466e42D729a75Ae584e1e2c29E0396AA886`](https://sepolia.etherscan.io/address/0x65c98466e42D729a75Ae584e1e2c29E0396AA886).

Deploy transaction: [`0x0e1c4bb1869ca6032fb0bec230f3582d499627809407041afc1d941255b980b4`](https://sepolia.etherscan.io/tx/0x0e1c4bb1869ca6032fb0bec230f3582d499627809407041afc1d941255b980b4).

The house float is 300 cUSDT, seeded from mock USDT. The app is live at [fog-topaz.vercel.app](https://fog-topaz.vercel.app) and points at this address.

## Deploy and seed

Put a Sepolia key in `contracts/.env` (see `.env.example`). Do not commit it. The key needs Sepolia ETH for gas.

```powershell
cd contracts
$env:PRIVATE_KEY = (Get-Content .env | Where-Object { $_ -like 'PRIVATE_KEY=*' }).Split('=',2)[1]
npx hardhat deploy --network sepolia
$env:FOG_ADDRESS = "<deployed address>"
npx hardhat run scripts/seed-house.ts --network sepolia
```

The seed script mints 300 mock USDT, shields it, and credits the house. Copy the address into `web/.env`:

```
VITE_FOG_ADDRESS=0x...
```

## Play

```powershell
cd web
npm run dev
```

Connect a demo wallet on Sepolia. Mint test USDT, shield it, arm the contract for one hour, and buy a raid for 10 cUSDT. Arming lets Fog move that wallet's whole cUSDT balance until the hour ends.

Pick a cell. The app public-decrypts the hit bit and submits the KMS proof. Take the payout, or step again. After a cash-out or a bust the coefficients unseal and the mines are drawn from the formula above.

## Submission

Still done by a person, before 14 December 2026, 23:59 AOE:

- A 3-minute on-camera pitch. AI video and AI voice are discarded.
- An X post introducing the project.
- The form at https://forms.zama.org/zama-developer-program-mainnet-season-5-confidential-gaming

See `THREAT-MODEL.md` for what stays encrypted.
