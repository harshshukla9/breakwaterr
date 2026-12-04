// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {HolidayCalendar} from "../src/HolidayCalendar.sol";
import {MarketTime} from "../src/libraries/MarketTime.sol";

/// Pins the seeded calendar to the NYSE's published holidays and early closes for 2026 and 2027
/// (nyse.com/markets/hours-calendars, read Dec 4, 2026).
contract HolidayCalendarTest is Test {
    HolidayCalendar cal;
    mapping(uint256 day => uint8 flags) expected;

    function setUp() public {
        cal = new HolidayCalendar(address(this));
        uint8 c = cal.CLOSED();
        uint8 e = cal.EARLY_CLOSE();
        _expect(2026, 1, 1, c);
        _expect(2026, 1, 19, c);
        _expect(2026, 2, 16, c);
        _expect(2026, 4, 3, c);
        _expect(2026, 5, 25, c);
        _expect(2026, 6, 19, c);
        _expect(2026, 7, 3, c);
        _expect(2026, 9, 7, c);
        _expect(2026, 11, 26, c);
        _expect(2026, 11, 27, e);
        _expect(2026, 12, 24, e);
        _expect(2026, 12, 25, c);
        _expect(2027, 1, 1, c);
        _expect(2027, 1, 18, c);
        _expect(2027, 2, 15, c);
        _expect(2027, 3, 26, c);
        _expect(2027, 5, 31, c);
        _expect(2027, 6, 18, c);
        _expect(2027, 7, 5, c);
        _expect(2027, 9, 6, c);
        _expect(2027, 11, 25, c);
        _expect(2027, 11, 26, e);
        _expect(2027, 12, 24, c);
    }

    function _expect(uint256 y, uint256 m, uint256 d, uint8 f) private {
        expected[MarketTime.daysFromCivil(y, m, d)] = f;
    }

    function test_seedMatchesNyseCalendar() public view {
        uint256 first = MarketTime.daysFromCivil(2026, 1, 1);
        uint256 last = MarketTime.daysFromCivil(2027, 12, 31);
        uint256 flagged;
        for (uint256 day = first; day <= last; day++) {
            assertEq(cal.flagsOf(day), expected[day]);
            if (expected[day] != 0) flagged++;
        }
        assertEq(flagged, 23);
        // No New Year's Day holiday is observed for Saturday, Jan 1, 2028.
        assertEq(cal.flagsOf(last + 1), 0);
    }
}
