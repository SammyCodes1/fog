// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @title FogToken
/// @notice Local confidential token for tests. Sepolia uses the official cUSDT mock instead.
contract FogToken is ZamaEthereumConfig, ERC7984 {
    constructor() ERC7984("Fog Mock USDT", "fUSDT", "") {}

    function mint(address to, uint64 amount) external {
        euint64 encrypted = FHE.asEuint64(amount);
        _mint(to, encrypted);
    }
}
