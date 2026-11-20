// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ITapeoutProcessor} from "./interfaces/ITapeout.sol";
import {HolidayCalendar} from "./HolidayCalendar.sol";
import {MarketTime} from "./libraries/MarketTime.sol";
import {Pins} from "./libraries/Pins.sol";
import {GasGuard} from "./libraries/GasGuard.sol";

/// @title GuardRouter
/// @notice The only path to a risk-increasing action. Turns chain facts into input bits, asks the TapeOut
///         circuits, and emits every decision. Solidity feeds facts; the policy lives in the gates.
///         If the processor is unreachable, risk-increasing actions are denied (fail closed).
///         Exits never pass through here.
contract GuardRouter {
    uint8 public constant TRADE = 0; // C1 TradeGuard
    uint8 public constant CLOCK = 1; // C2 SessionClock
    uint8 public constant LEVERAGE = 2; // C3 LeverageGuard
    uint8 public constant BREAKER = 3; // C4 Breaker

    uint256 public constant TIMELOCK = 24 hours;
    uint256 public constant RESET_COOLDOWN = 1 hours;

    HolidayCalendar public immutable calendar;
    address public owner;
    address public guardian;
    address public manager;

    ITapeoutProcessor public processor;
    uint256[4] internal _ids;
    bytes32[4] internal _netlistHash;

    /// @notice C4 latch state, as the processor's step() returns it.
    bytes public breakerState;
    uint64 public lastTrip;

    struct Proposal {
        ITapeoutProcessor processor;
        uint256[4] ids;
        uint64 eta;
    }

    Proposal internal _proposal;

    event Decision(address indexed account, uint8 indexed circuit, uint256 circuitId, bytes inputs, bytes outputs);
    event GuardUnavailable(address indexed account, uint8 indexed circuit, uint256 circuitId);
    event CircuitsProposed(address processor, uint256[4] ids, uint256 eta);
    event CircuitsSet(address processor, uint256[4] ids, bytes32[4] netlistHashes);
    event BreakerTripped(bool deviation, bool guardian);
    event BreakerReset();
    event ManagerSet(address manager);
    event GuardianSet(address guardian);
    event OwnerChanged(address owner);

    error NotOwner();
    error NotGuardian();
    error NotManager();
    error ManagerAlreadySet();
    error NotReady();
    error BadCircuit(uint8 circuit);
    error Cooldown();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyManager() {
        if (msg.sender != manager) revert NotManager();
        _;
    }

    constructor(
        address owner_,
        address guardian_,
        HolidayCalendar calendar_,
        ITapeoutProcessor processor_,
        uint256[4] memory ids_
    ) {
        owner = owner_;
        guardian = guardian_;
        calendar = calendar_;
        _setCircuits(processor_, ids_);
    }

    // ---------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------

    function circuitIds() external view returns (uint256[4] memory) {
        return _ids;
    }

    function netlistHashes() external view returns (bytes32[4] memory) {
        return _netlistHash;
    }

    function pendingCircuits() external view returns (address, uint256[4] memory, uint64) {
        return (address(_proposal.processor), _proposal.ids, _proposal.eta);
    }

    /// @notice SessionClock input bits for a timestamp.
    function clockInputs(uint256 ts) public view returns (bytes memory) {
        uint256 day = MarketTime.dayIndex(ts);
        (bool holToday, bool holTomorrow, bool early) = calendar.lookup(day);
        return Pins.sessionClock(
            MarketTime.dow(day), MarketTime.slot(ts), MarketTime.isUsDst(ts), holToday, holTomorrow, early
        );
    }

    /// @notice Market state at `ts`, evaluated by C2. CLOSED if the processor fails.
    function marketStateAt(uint256 ts) public view returns (uint8 state, bool ok) {
        bytes memory inp = clockInputs(ts);
        uint256 g = gasleft();
        try processor.eval(_ids[CLOCK], inp) returns (bytes memory out) {
            return (uint8(Pins.field(out, 0, 2)), true);
        } catch {
            GasGuard.check(g);
            return (Pins.CLOSED, false);
        }
    }

    function marketState() public view returns (uint8 state) {
        (state,) = marketStateAt(block.timestamp);
    }

    /// @notice Breaker latch (C4 state bit 0).
    function paused() public view returns (bool) {
        return Pins.bit(breakerState, 0);
    }

    /// @notice What C1 would answer, without emitting or stepping the breaker.
    function previewTrade(uint8 amt, uint8 cap, bool fresh, bool slipOk, bool hoursOnly)
        external
        view
        returns (bool allow, uint8 reason)
    {
        uint8 s = marketState();
        bytes memory inp = Pins.tradeGuard(amt, cap, fresh, slipOk, paused(), _open(s), hoursOnly);
        uint256 g = gasleft();
        try processor.eval(_ids[TRADE], inp) returns (bytes memory out) {
            return (Pins.bit(out, 0), uint8(Pins.field(out, 1, 2)));
        } catch {
            GasGuard.check(g);
            return (false, Pins.REASON_PAUSED_OR_CLOSED);
        }
    }

    /// @notice What C3 would answer in the current market state, without emitting.
    function previewLeverage(uint8 cur, uint8 post, uint8 profile, bool fresh)
        external
        view
        returns (bool allowBorrow, bool force, uint8 target)
    {
        return _evalLeverage(cur, post, profile, marketState(), fresh);
    }

    function previewLeverageAt(uint8 cur, uint8 post, uint8 profile, uint8 state, bool fresh)
        external
        view
        returns (bool allowBorrow, bool force, uint8 target)
    {
        return _evalLeverage(cur, post, profile, state, fresh);
    }

    // ---------------------------------------------------------------------------------------------
    // Decisions (PlanManager only)
    // ---------------------------------------------------------------------------------------------

    /// @notice C4 beat (only if a trip is observed), then C2, then C1. Denied if any call fails.
    function tradeCheck(address account, uint8 amt, uint8 cap, bool fresh, bool slipOk, bool tripDev, bool hoursOnly)
        external
        onlyManager
        returns (bool allow, uint8 reason)
    {
        if (tripDev) _breakerBeat(account, true, false, false);
        uint8 s = _clockDecision(account);
        bytes memory inp = Pins.tradeGuard(amt, cap, fresh, slipOk, paused(), _open(s), hoursOnly);
        uint256 g = gasleft();
        try processor.eval(_ids[TRADE], inp) returns (bytes memory out) {
            emit Decision(account, TRADE, _ids[TRADE], inp, out);
            return (Pins.bit(out, 0), uint8(Pins.field(out, 1, 2)));
        } catch {
            GasGuard.check(g);
            emit GuardUnavailable(account, TRADE, _ids[TRADE]);
            return (false, Pins.REASON_PAUSED_OR_CLOSED);
        }
    }

    /// @notice C2 then C3. A tripped breaker blocks borrowing but never blocks a trim.
    ///         If C3 is unreachable: no borrow and no forced trim (exits stay open regardless).
    function leverageCheck(address account, uint8 cur, uint8 post, uint8 profile, bool fresh)
        external
        onlyManager
        returns (bool allowBorrow, bool force, uint8 target)
    {
        uint8 s = _clockDecision(account);
        bytes memory inp = Pins.leverageGuard(cur, post, profile, s, fresh);
        uint256 g = gasleft();
        try processor.eval(_ids[LEVERAGE], inp) returns (bytes memory out) {
            emit Decision(account, LEVERAGE, _ids[LEVERAGE], inp, out);
            allowBorrow = Pins.bit(out, 0) && !paused();
            force = Pins.bit(out, 1);
            target = uint8(Pins.field(out, 2, 2));
        } catch {
            GasGuard.check(g);
            emit GuardUnavailable(account, LEVERAGE, _ids[LEVERAGE]);
        }
    }

    /// @notice Price deviation seen by the manager outside a trade (e.g. during a trim).
    function reportDeviation(address account) external onlyManager {
        _breakerBeat(account, true, false, false);
    }

    // ---------------------------------------------------------------------------------------------
    // Breaker controls
    // ---------------------------------------------------------------------------------------------

    function guardianPause() external {
        if (msg.sender != guardian) revert NotGuardian();
        _breakerBeat(msg.sender, false, true, false);
    }

    function resetBreaker() external onlyOwner {
        if (block.timestamp < uint256(lastTrip) + RESET_COOLDOWN) revert Cooldown();
        _breakerBeat(msg.sender, false, false, true);
        emit BreakerReset();
    }

    // ---------------------------------------------------------------------------------------------
    // Admin: circuit pointers behind a 24-hour timelock
    // ---------------------------------------------------------------------------------------------

    function setManager(address manager_) external onlyOwner {
        if (manager != address(0)) revert ManagerAlreadySet();
        manager = manager_;
        emit ManagerSet(manager_);
    }

    function setGuardian(address guardian_) external onlyOwner {
        guardian = guardian_;
        emit GuardianSet(guardian_);
    }

    function setOwner(address owner_) external onlyOwner {
        owner = owner_;
        emit OwnerChanged(owner_);
    }

    function proposeCircuits(ITapeoutProcessor processor_, uint256[4] calldata ids_) external onlyOwner {
        _validate(processor_, ids_);
        uint64 eta = uint64(block.timestamp + TIMELOCK);
        _proposal = Proposal(processor_, ids_, eta);
        emit CircuitsProposed(address(processor_), ids_, eta);
    }

    /// @notice Anyone may switch to the proposed circuits once the timelock has passed.
    function executeCircuits() external {
        Proposal memory p = _proposal;
        if (p.eta == 0 || block.timestamp < p.eta) revert NotReady();
        delete _proposal;
        _setCircuits(p.processor, p.ids);
    }

    // ---------------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------------

    function _open(uint8 s) internal pure returns (bool) {
        return s == Pins.SESSION || s == Pins.EXTENDED;
    }

    function _clockDecision(address account) internal returns (uint8) {
        bytes memory inp = clockInputs(block.timestamp);
        uint256 g = gasleft();
        try processor.eval(_ids[CLOCK], inp) returns (bytes memory out) {
            emit Decision(account, CLOCK, _ids[CLOCK], inp, out);
            return uint8(Pins.field(out, 0, 2));
        } catch {
            GasGuard.check(g);
            emit GuardUnavailable(account, CLOCK, _ids[CLOCK]);
            return Pins.CLOSED;
        }
    }

    function _evalLeverage(uint8 cur, uint8 post, uint8 profile, uint8 state, bool fresh)
        internal
        view
        returns (bool allowBorrow, bool force, uint8 target)
    {
        bytes memory inp = Pins.leverageGuard(cur, post, profile, state, fresh);
        uint256 g = gasleft();
        try processor.eval(_ids[LEVERAGE], inp) returns (bytes memory out) {
            allowBorrow = Pins.bit(out, 0) && !paused();
            force = Pins.bit(out, 1);
            target = uint8(Pins.field(out, 2, 2));
        } catch {
            GasGuard.check(g);
        }
    }

    /// @dev If step() fails, the breaker is treated as tripped for a trip and left unchanged for a reset.
    function _breakerBeat(address account, bool dev, bool guard_, bool reset) internal {
        bytes memory inp = Pins.breaker(dev, guard_, reset);
        bytes memory state = breakerState.length == 0 ? new bytes(1) : breakerState;
        uint256 g = gasleft();
        try processor.step(_ids[BREAKER], state, inp) returns (bytes memory newState, bytes memory out) {
            emit Decision(account, BREAKER, _ids[BREAKER], inp, out);
            breakerState = newState;
        } catch {
            GasGuard.check(g);
            emit GuardUnavailable(account, BREAKER, _ids[BREAKER]);
            if (dev || guard_) breakerState = hex"01";
        }
        if (dev || guard_) {
            lastTrip = uint64(block.timestamp);
            emit BreakerTripped(dev, guard_);
        }
    }

    function _validate(ITapeoutProcessor p, uint256[4] memory ids) internal view {
        uint32[4] memory nIn = [Pins.C1_IN, Pins.C2_IN, Pins.C3_IN, Pins.C4_IN];
        uint32[4] memory nOut = [Pins.C1_OUT, Pins.C2_OUT, Pins.C3_OUT, Pins.C4_OUT];
        for (uint8 i; i < 4; ++i) {
            (uint32 a, uint32 b, uint32 st,) = p.circuitInfo(ids[i]);
            bool wantState = i == BREAKER;
            if (a != nIn[i] || b != nOut[i] || (wantState ? st != 1 : st != 0)) revert BadCircuit(i);
        }
    }

    function _setCircuits(ITapeoutProcessor p, uint256[4] memory ids) internal {
        _validate(p, ids);
        processor = p;
        _ids = ids;
        for (uint256 i; i < 4; ++i) {
            _netlistHash[i] = keccak256(p.netlist(ids[i]));
        }
        emit CircuitsSet(address(p), ids, _netlistHash);
    }
}
