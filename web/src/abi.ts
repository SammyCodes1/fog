import { parseAbi } from "viem";

export const fogAbi = parseAbi([
  "function fund() returns (uint256 raidId)",
  "function finalizeFund(uint256 raidId, bytes cleartext, bytes proof)",
  "function step(uint8 cell)",
  "function finalizeStep(uint256 raidId, bytes cleartext, bytes proof)",
  "function cashOut()",
  "function activeRaid(address player) view returns (uint256)",
  "function payout(uint8 depth) view returns (uint64)",
  "function houseFloat() view returns (uint256)",
  "function reserved() view returns (uint256)",
  "function openCount() view returns (uint256)",
  "function raid(uint256 raidId) view returns (address player, uint8 status, uint8 depth, uint8 pendingCell, bool unsealed, bytes32 pendingHit, bytes32 funded, bytes32 coeffA, bytes32 coeffB, uint8[5] path)",
  "error BadStatus()",
  "error DepthEmpty()",
  "error CellRepeated()",
  "error RaidAlreadyOpen()",
]);

export const underlyingAbi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
]);

export const wrapperAbi = parseAbi([
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
]);
