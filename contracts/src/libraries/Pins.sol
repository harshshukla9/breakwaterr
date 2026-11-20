// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Pins
/// @notice Pinouts of the four Breakwater circuits. Must match circuits/src/circuits.ts.
///         Input i is bit (i % 8) of byte (i / 8); multi-bit fields are little-endian.
library Pins {
    // C2 market states
    uint8 internal constant SESSION = 0;
    uint8 internal constant EXTENDED = 1;
    uint8 internal constant CLOSING_SOON = 2;
    uint8 internal constant CLOSED = 3;

    // risk profiles
    uint8 internal constant SAFE = 0;
    uint8 internal constant BALANCED = 1;
    uint8 internal constant BOOST = 2;

    // C1 reasons
    uint8 internal constant REASON_OK = 0;
    uint8 internal constant REASON_OVER_CAP = 1;
    uint8 internal constant REASON_ORACLE = 2;
    uint8 internal constant REASON_PAUSED_OR_CLOSED = 3;

    // C3 targets
    uint8 internal constant TARGET_NONE = 0;
    uint8 internal constant TARGET_TRIM_25 = 1;
    uint8 internal constant TARGET_TRIM_15 = 2;
    uint8 internal constant TARGET_REPAY_ALL = 3;

    uint32 internal constant C1_IN = 17;
    uint32 internal constant C1_OUT = 3;
    uint32 internal constant C2_IN = 13;
    uint32 internal constant C2_OUT = 2;
    uint32 internal constant C3_IN = 19;
    uint32 internal constant C3_OUT = 4;
    uint32 internal constant C4_IN = 3;
    uint32 internal constant C4_OUT = 1;

    function b(bool x) private pure returns (uint256) {
        return x ? 1 : 0;
    }

    /// @param amt tick amount in $10 buckets (0..63)
    /// @param cap per-tick cap in $10 buckets (0..63)
    function tradeGuard(uint8 amt, uint8 cap, bool fresh, bool slipOk, bool paused, bool open, bool hoursOnly)
        internal
        pure
        returns (bytes memory)
    {
        uint256 v = uint256(amt & 63) | (uint256(cap & 63) << 6) | (b(fresh) << 12) | (b(slipOk) << 13)
            | (b(paused) << 14) | (b(open) << 15) | (b(hoursOnly) << 16);
        return pack(v, C1_IN);
    }

    /// @param dow day of week, UTC, 0 = Monday
    /// @param slot 30-minute slot of the UTC day (0..47)
    function sessionClock(uint8 dow, uint8 slot, bool dst, bool holToday, bool holTomorrow, bool earlyClose)
        internal
        pure
        returns (bytes memory)
    {
        uint256 v = uint256(dow & 7) | (uint256(slot & 63) << 3) | (b(dst) << 9) | (b(holToday) << 10)
            | (b(holTomorrow) << 11) | (b(earlyClose) << 12);
        return pack(v, C2_IN);
    }

    /// @param cur current LTV in whole percent, saturating at 127
    /// @param post LTV after the requested action, saturating at 127
    function leverageGuard(uint8 cur, uint8 post, uint8 profile, uint8 state, bool fresh)
        internal
        pure
        returns (bytes memory)
    {
        uint256 v = uint256(cur & 127) | (uint256(post & 127) << 7) | (uint256(profile & 3) << 14)
            | (uint256(state & 3) << 16) | (b(fresh) << 18);
        return pack(v, C3_IN);
    }

    function breaker(bool tripDev, bool tripGuardian, bool reset) internal pure returns (bytes memory) {
        return pack(b(tripDev) | (b(tripGuardian) << 1) | (b(reset) << 2), C4_IN);
    }

    /// @notice The low nBits of v as ceil(nBits / 8) bytes, least-significant byte first.
    function pack(uint256 v, uint256 nBits) internal pure returns (bytes memory out) {
        uint256 n = (nBits + 7) / 8;
        out = new bytes(n);
        for (uint256 i; i < n; ++i) {
            out[i] = bytes1(uint8(v >> (8 * i)));
        }
        if (nBits % 8 != 0) out[n - 1] = bytes1(uint8(out[n - 1]) & uint8((1 << (nBits % 8)) - 1));
    }

    /// @notice Bits [from, from + n) of a packed vector as an integer. Missing bytes read as 0.
    function field(bytes memory v, uint256 from, uint256 n) internal pure returns (uint256 r) {
        for (uint256 i; i < n; ++i) {
            uint256 k = from + i;
            if (k / 8 < v.length && (uint8(v[k / 8]) >> (k % 8)) & 1 == 1) r |= 1 << i;
        }
    }

    function bit(bytes memory v, uint256 i) internal pure returns (bool) {
        return field(v, i, 1) == 1;
    }
}
