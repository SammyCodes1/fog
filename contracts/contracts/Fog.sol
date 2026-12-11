// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/// @title FOG
/// @notice A sealed 8×8 mine chart. Twenty mine cells stay encrypted until the raid ends.
///         Each step publishes one KMS-proven bit: hit or safe. Cash out banks the depth.
///         A hit pays nothing, including after a deep run.
/// @dev The map is `cell(i) = (a * i + b) & 63` for i in 0..19. `a` is forced odd, so those
///      twenty indices are distinct. Entry and payouts are a public 10 cUSDT so the house can
///      reserve the worst case. The secret that matters is the map.
contract Fog is ZamaEthereumConfig {
    enum Status {
        None,
        Funding,
        Playing,
        Stepping,
        Bust,
        Cashed,
        Refunded
    }

    struct Raid {
        address player;
        Status status;
        uint8 depth;
        uint8 pendingCell;
        bool unsealed;
        ebool pendingHit;
        euint64 funded;
        euint8 a;
        euint8 b;
        uint8[5] path;
    }

    struct PendingSeed {
        address who;
        uint64 claimed;
        bool open;
        euint64 got;
    }

    uint256 public constant ENTRY = 10_000_000;
    uint256 public constant MAX_PAYOUT = 62_000_000;
    uint8 public constant MAX_DEPTH = 5;
    uint8 public constant MINE_COUNT = 20;
    uint8 public constant GRID = 64;
    uint256 public constant MAX_OPEN = 3;

    IERC7984 public immutable token;

    uint256 public nextId;
    uint256 public houseFloat;
    uint256 public reserved;
    uint256 public openCount;

    mapping(uint256 id => Raid) internal _raids;
    mapping(address player => uint256) public activeRaid;
    PendingSeed public pendingSeed;

    event RaidFunded(uint256 indexed raidId, address indexed player);
    event RaidLive(uint256 indexed raidId);
    event RaidRefunded(uint256 indexed raidId, uint64 amount);
    event StepTaken(uint256 indexed raidId, uint8 cell);
    event StepResolved(uint256 indexed raidId, bool hit, uint8 depth);
    event RaidCashed(uint256 indexed raidId, uint8 depth, uint64 payout);
    event RaidBust(uint256 indexed raidId, uint8 depth);
    event Unsealed(uint256 indexed raidId);
    event Seeded(address indexed who, uint64 amount);

    error RaidAlreadyOpen();
    error BadStatus();
    error BadCell();
    error CellRepeated();
    error HouseShort();
    error TooManyRaids();
    error DepthEmpty();
    error SeedPending();
    error NoSeed();
    error AmountZero();

    constructor(IERC7984 token_) {
        token = token_;
    }

    /// @notice Cash-out amount for a depth that is already banked. Depth 0 pays nothing.
    function payout(uint8 depth) public pure returns (uint64) {
        if (depth == 1) return 13_000_000;
        if (depth == 2) return 18_000_000;
        if (depth == 3) return 27_000_000;
        if (depth == 4) return 40_000_000;
        if (depth == 5) return 62_000_000;
        return 0;
    }

    /// @notice Rebuild one mine cell from the unsealed coefficients.
    function mineCell(uint8 coeffA, uint8 coeffB, uint8 index) public pure returns (uint8) {
        return uint8((uint16(coeffA) * uint16(index) + uint16(coeffB)) & 63);
    }

    function raid(uint256 raidId)
        external
        view
        returns (
            address player,
            Status status,
            uint8 depth,
            uint8 pendingCell,
            bool unsealed,
            bytes32 pendingHit,
            bytes32 funded,
            bytes32 coeffA,
            bytes32 coeffB,
            uint8[5] memory path
        )
    {
        Raid storage stored = _raids[raidId];
        player = stored.player;
        status = stored.status;
        depth = stored.depth;
        pendingCell = stored.pendingCell;
        unsealed = stored.unsealed;
        pendingHit = FHE.toBytes32(stored.pendingHit);
        funded = FHE.toBytes32(stored.funded);
        coeffA = FHE.toBytes32(stored.a);
        coeffB = FHE.toBytes32(stored.b);
        path = stored.path;
    }

    /// @notice Pull `amount` of confidential tokens into the house. Finalize with the KMS proof.
    function depositSeed(uint64 amount) external {
        if (pendingSeed.open) revert SeedPending();
        if (amount == 0) revert AmountZero();

        euint64 requested = FHE.asEuint64(amount);
        FHE.allowTransient(requested, address(token));
        euint64 got = token.confidentialTransferFrom(msg.sender, address(this), requested);
        FHE.makePubliclyDecryptable(got);

        pendingSeed = PendingSeed({who: msg.sender, claimed: amount, open: true, got: got});
    }

    /// @notice Credit the house only when the decrypted transfer matches the claimed amount.
    function finalizeSeed(bytes calldata cleartext, bytes calldata proof) external {
        if (!pendingSeed.open) revert NoSeed();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(pendingSeed.got);
        FHE.checkSignatures(handles, cleartext, proof);

        uint256 got = abi.decode(cleartext, (uint256));
        address who = pendingSeed.who;
        uint64 claimed = pendingSeed.claimed;
        pendingSeed.open = false;

        if (got != claimed) {
            if (got > 0) _send(who, uint64(got));
            return;
        }

        houseFloat += got;
        emit Seeded(who, uint64(got));
    }

    /// @notice Pull the public 10 cUSDT entry. The raid stays in Funding until the amount is proven.
    function fund() external returns (uint256 raidId) {
        if (activeRaid[msg.sender] != 0) revert RaidAlreadyOpen();

        euint64 requested = FHE.asEuint64(uint64(ENTRY));
        FHE.allowTransient(requested, address(token));
        euint64 got = token.confidentialTransferFrom(msg.sender, address(this), requested);
        FHE.makePubliclyDecryptable(got);

        raidId = ++nextId;
        Raid storage stored = _raids[raidId];
        stored.player = msg.sender;
        stored.status = Status.Funding;
        stored.funded = got;
        activeRaid[msg.sender] = raidId;
        emit RaidFunded(raidId, msg.sender);
    }

    /// @notice Deal the sealed map when the entry is exactly 10 cUSDT and the house can cover 6.20×.
    function finalizeFund(uint256 raidId, bytes calldata cleartext, bytes calldata proof) external {
        Raid storage stored = _raids[raidId];
        if (stored.status != Status.Funding) revert BadStatus();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(stored.funded);
        FHE.checkSignatures(handles, cleartext, proof);

        uint256 got = abi.decode(cleartext, (uint256));
        if (got != ENTRY || houseFloat < reserved + MAX_PAYOUT || openCount >= MAX_OPEN) {
            if (got > 0) _send(stored.player, uint64(got));
            _close(stored, Status.Refunded);
            emit RaidRefunded(raidId, uint64(got));
            return;
        }

        houseFloat += ENTRY;
        reserved += MAX_PAYOUT;
        openCount += 1;

        // b is in 0..63. a is odd, so i -> (a * i + b) mod 64 is injective for i in 0..19.
        stored.b = FHE.randEuint8(GRID);
        stored.a = FHE.or(FHE.randEuint8(), 1);
        FHE.allowThis(stored.a);
        FHE.allowThis(stored.b);
        stored.status = Status.Playing;
        emit RaidLive(raidId);
    }

    /// @notice Step on a cell. The hit bit is published for a later KMS-proven finalize.
    function step(uint8 cell) external {
        Raid storage stored = _active(msg.sender);
        if (stored.status != Status.Playing) revert BadStatus();
        if (cell >= GRID) revert BadCell();
        for (uint8 i = 0; i < stored.depth; ) {
            if (stored.path[i] == cell) revert CellRepeated();
            unchecked {
                ++i;
            }
        }

        ebool hit = FHE.asEbool(false);
        for (uint8 i = 0; i < MINE_COUNT; ) {
            euint8 mine = FHE.and(FHE.add(FHE.mul(stored.a, i), stored.b), 63);
            hit = FHE.or(hit, FHE.eq(mine, cell));
            unchecked {
                ++i;
            }
        }
        FHE.makePubliclyDecryptable(hit);

        stored.pendingHit = hit;
        stored.pendingCell = cell;
        stored.status = Status.Stepping;
        emit StepTaken(activeRaid[msg.sender], cell);
    }

    /// @notice Anyone may submit the KMS proof for a pending step.
    function finalizeStep(uint256 raidId, bytes calldata cleartext, bytes calldata proof) external {
        Raid storage stored = _raids[raidId];
        if (stored.status != Status.Stepping) revert BadStatus();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(stored.pendingHit);
        FHE.checkSignatures(handles, cleartext, proof);

        uint256 bit = abi.decode(cleartext, (uint256));
        if (bit == 1) {
            uint8 depth = stored.depth;
            _close(stored, Status.Bust);
            _unseal(raidId, stored);
            _release();
            emit RaidBust(raidId, depth);
            return;
        }

        stored.path[stored.depth] = stored.pendingCell;
        stored.depth += 1;
        if (stored.depth == MAX_DEPTH) {
            _cash(raidId, stored);
            return;
        }
        stored.status = Status.Playing;
        emit StepResolved(raidId, false, stored.depth);
    }

    /// @notice Bank the current depth. A later hit would have paid zero.
    function cashOut() external {
        uint256 raidId = activeRaid[msg.sender];
        Raid storage stored = _raids[raidId];
        if (stored.status != Status.Playing) revert BadStatus();
        if (stored.depth == 0) revert DepthEmpty();
        _cash(raidId, stored);
    }

    function _cash(uint256 raidId, Raid storage stored) internal {
        uint64 amount = payout(stored.depth);
        uint8 depth = stored.depth;
        _close(stored, Status.Cashed);
        _unseal(raidId, stored);
        _release();
        houseFloat -= amount;
        _send(stored.player, amount);
        emit RaidCashed(raidId, depth, amount);
    }

    function _unseal(uint256 raidId, Raid storage stored) internal {
        if (stored.unsealed) return;
        FHE.makePubliclyDecryptable(stored.a);
        FHE.makePubliclyDecryptable(stored.b);
        stored.unsealed = true;
        emit Unsealed(raidId);
    }

    function _release() internal {
        reserved -= MAX_PAYOUT;
        openCount -= 1;
    }

    function _close(Raid storage stored, Status status) internal {
        stored.status = status;
        activeRaid[stored.player] = 0;
    }

    function _send(address to, uint64 amount) internal {
        euint64 encrypted = FHE.asEuint64(amount);
        FHE.allowTransient(encrypted, address(token));
        token.confidentialTransfer(to, encrypted);
    }

    function _active(address player) internal view returns (Raid storage stored) {
        stored = _raids[activeRaid[player]];
        if (stored.player != player) revert BadStatus();
    }
}
