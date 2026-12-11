// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Fog} from "./Fog.sol";

/// @title FogHarness
/// @notice Test-only unseal. Not part of the Sepolia deployment.
contract FogHarness is Fog {
    constructor(IERC7984 token_) Fog(token_) {}

    function debugUnseal(uint256 raidId) external {
        Raid storage stored = _raids[raidId];
        if (stored.status != Status.Playing) revert BadStatus();
        _unseal(raidId, stored);
    }
}
