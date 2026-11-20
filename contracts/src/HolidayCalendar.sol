// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {MarketTime} from "./libraries/MarketTime.sol";

/// @title HolidayCalendar
/// @notice NYSE full-day closures and 13:00 ET early closes, keyed by UTC day index. Seeded with 2026 and 2027.
///         Changes go through a 24-hour timelock so users can see them before they apply.
contract HolidayCalendar {
    uint8 public constant CLOSED = 1;
    uint8 public constant EARLY_CLOSE = 2;
    uint256 public constant TIMELOCK = 24 hours;

    address public owner;
    mapping(uint256 day => uint8 flags) public flagsOf;

    struct Pending {
        uint8 flags;
        uint64 eta;
        bool set;
    }

    mapping(uint256 day => Pending) public pending;

    event DayFlagsProposed(uint256 indexed day, uint8 flags, uint256 eta);
    event DayFlagsSet(uint256 indexed day, uint8 flags);
    event OwnerChanged(address indexed owner);

    error NotOwner();
    error NotReady();
    error BadFlags();

    constructor(address owner_) {
        owner = owner_;
        emit OwnerChanged(owner_);
        // 2026 (NYSE published calendar)
        _seed(2026, 1, 1, CLOSED); // New Year's Day
        _seed(2026, 1, 19, CLOSED); // Martin Luther King Jr. Day
        _seed(2026, 2, 16, CLOSED); // Washington's Birthday
        _seed(2026, 4, 3, CLOSED); // Good Friday
        _seed(2026, 5, 25, CLOSED); // Memorial Day
        _seed(2026, 6, 19, CLOSED); // Juneteenth
        _seed(2026, 7, 3, CLOSED); // Independence Day (observed)
        _seed(2026, 9, 7, CLOSED); // Labor Day
        _seed(2026, 11, 26, CLOSED); // Thanksgiving
        _seed(2026, 11, 27, EARLY_CLOSE); // day after Thanksgiving
        _seed(2026, 12, 24, EARLY_CLOSE); // Christmas Eve
        _seed(2026, 12, 25, CLOSED); // Christmas
        // 2027
        _seed(2027, 1, 1, CLOSED);
        _seed(2027, 1, 18, CLOSED);
        _seed(2027, 2, 15, CLOSED);
        _seed(2027, 3, 26, CLOSED); // Good Friday
        _seed(2027, 5, 31, CLOSED);
        _seed(2027, 6, 18, CLOSED); // Juneteenth (observed)
        _seed(2027, 7, 5, CLOSED); // Independence Day (observed)
        _seed(2027, 9, 6, CLOSED);
        _seed(2027, 11, 25, CLOSED);
        _seed(2027, 11, 26, EARLY_CLOSE);
        _seed(2027, 12, 24, CLOSED); // Christmas (observed)
    }

    function _seed(uint256 y, uint256 m, uint256 d, uint8 f) private {
        uint256 day = MarketTime.daysFromCivil(y, m, d);
        flagsOf[day] = f;
        emit DayFlagsSet(day, f);
    }

    /// @return holToday NYSE closed on `day`
    /// @return holTomorrow NYSE closed on `day + 1`
    /// @return earlyClose session on `day` ends at 13:00 ET
    function lookup(uint256 day) external view returns (bool holToday, bool holTomorrow, bool earlyClose) {
        uint8 f = flagsOf[day];
        holToday = f & CLOSED != 0;
        holTomorrow = flagsOf[day + 1] & CLOSED != 0;
        earlyClose = f & EARLY_CLOSE != 0;
    }

    function propose(uint256 day, uint8 flags) external {
        if (msg.sender != owner) revert NotOwner();
        if (flags > 3) revert BadFlags();
        uint64 eta = uint64(block.timestamp + TIMELOCK);
        pending[day] = Pending(flags, eta, true);
        emit DayFlagsProposed(day, flags, eta);
    }

    /// @notice Anyone may apply a proposal once its timelock has passed.
    function execute(uint256 day) external {
        Pending memory p = pending[day];
        if (!p.set || block.timestamp < p.eta) revert NotReady();
        delete pending[day];
        flagsOf[day] = p.flags;
        emit DayFlagsSet(day, p.flags);
    }

    function setOwner(address owner_) external {
        if (msg.sender != owner) revert NotOwner();
        owner = owner_;
        emit OwnerChanged(owner_);
    }
}
