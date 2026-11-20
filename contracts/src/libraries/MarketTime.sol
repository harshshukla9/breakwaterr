// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MarketTime
/// @notice Calendar facts the SessionClock circuit needs: UTC day index, day of week, 30-minute slot and
///         whether US daylight time is in effect (second Sunday of March 02:00 EST to first Sunday of
///         November 02:00 EDT, i.e. 07:00 UTC and 06:00 UTC).
library MarketTime {
    uint256 internal constant DAY = 1 days;

    function dayIndex(uint256 ts) internal pure returns (uint256) {
        return ts / DAY;
    }

    /// @return 0 = Monday ... 6 = Sunday (1970-01-01 was a Thursday)
    function dow(uint256 day) internal pure returns (uint8) {
        return uint8((day + 3) % 7);
    }

    function slot(uint256 ts) internal pure returns (uint8) {
        return uint8((ts % DAY) / 30 minutes);
    }

    /// @notice Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's days_from_civil).
    function daysFromCivil(uint256 y, uint256 m, uint256 d) internal pure returns (uint256) {
        if (m <= 2) y -= 1;
        uint256 era = y / 400;
        uint256 yoe = y - era * 400;
        uint256 mp = m > 2 ? m - 3 : m + 9;
        uint256 doy = (153 * mp + 2) / 5 + d - 1;
        uint256 doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        return era * 146097 + doe - 719468;
    }

    function yearOf(uint256 day) internal pure returns (uint256 y) {
        uint256 z = day + 719468;
        uint256 era = z / 146097;
        uint256 doe = z - era * 146097;
        uint256 yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        y = yoe + era * 400;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        uint256 m = mp < 10 ? mp + 3 : mp - 9;
        if (m <= 2) y += 1;
    }

    function firstSundayOnOrAfter(uint256 day) internal pure returns (uint256) {
        return day + (13 - dow(day)) % 7; // Sunday = 6
    }

    function isUsDst(uint256 ts) internal pure returns (bool) {
        uint256 y = yearOf(dayIndex(ts));
        uint256 start = (firstSundayOnOrAfter(daysFromCivil(y, 3, 1)) + 7) * DAY + 7 hours;
        uint256 end = firstSundayOnOrAfter(daysFromCivil(y, 11, 1)) * DAY + 6 hours;
        return ts >= start && ts < end;
    }
}
