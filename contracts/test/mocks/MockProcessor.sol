// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice TapeOut processor stand-in with TAP-02 semantics (NAND + LATCH), for unit tests.
///         The fork tests run the same netlists on the real processor.
contract MockProcessor {
    struct Circuit {
        bytes nl;
        uint32 nIn;
        uint32 nOut;
        uint32 nState;
        uint32 gates;
    }

    uint256 public constant TAPEOUT_FEE = 0;
    uint256 public nextId = 1;
    mapping(uint256 => Circuit) internal _c;

    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256 id) {
        require(nOut >= 1, "nOut");
        uint256 p;
        uint256 k = 2 + uint256(nIn);
        uint256 total;
        while (p < nl.length) {
            p += uint8(nl[p]) == 0 ? 7 : uint8(nl[p]) == 1 ? 4 : type(uint256).max / 2;
            total++;
        }
        require(p == nl.length, "malformed");
        uint256 nSig = k + total;
        uint256 latches;
        p = 0;
        while (p < nl.length) {
            if (uint8(nl[p]) == 0) {
                require(_u24(nl, p + 1) < k && _u24(nl, p + 4) < k, "future signal");
                p += 7;
            } else {
                require(_u24(nl, p + 1) < nSig, "latch d");
                latches++;
                p += 4;
            }
            k++;
        }
        require(total >= nOut, "too few");
        id = nextId++;
        _c[id] = Circuit(nl, nIn, nOut, uint32(latches), uint32(total));
    }

    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32) {
        Circuit storage c = _c[id];
        require(c.nOut != 0, "no circuit");
        return (c.nIn, c.nOut, c.nState, c.gates);
    }

    function netlist(uint256 id) external view returns (bytes memory) {
        return _c[id].nl;
    }

    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory out) {
        Circuit storage c = _c[id];
        require(c.nOut != 0, "no circuit");
        require(c.nState == 0, "has latch: use step");
        (, out) = _beat(c, "", inputs);
    }

    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory, bytes memory)
    {
        Circuit storage c = _c[id];
        require(c.nOut != 0, "no circuit");
        return _beat(c, state, inputs);
    }

    function _u24(bytes memory nl, uint256 p) internal pure returns (uint256) {
        return (uint256(uint8(nl[p])) << 16) | (uint256(uint8(nl[p + 1])) << 8) | uint256(uint8(nl[p + 2]));
    }

    function _bit(bytes memory v, uint256 i) internal pure returns (uint8) {
        return i / 8 < v.length ? (uint8(v[i / 8]) >> (i % 8)) & 1 : 0;
    }

    function _beat(Circuit storage c, bytes memory state, bytes memory inputs)
        internal
        view
        returns (bytes memory newState, bytes memory out)
    {
        bytes memory nl = c.nl;
        uint256 nIn = c.nIn;
        uint256 nSig = 2 + nIn + c.gates;
        uint8[] memory s = new uint8[](nSig);
        s[1] = 1;
        for (uint256 i; i < nIn; ++i) {
            s[2 + i] = _bit(inputs, i);
        }
        uint256 p;
        uint256 k = 2 + nIn;
        uint256 li;
        while (p < nl.length) {
            if (uint8(nl[p]) == 0) {
                s[k] = 1 - (s[_u24(nl, p + 1)] & s[_u24(nl, p + 4)]);
                p += 7;
            } else {
                s[k] = _bit(state, li++);
                p += 4;
            }
            k++;
        }
        newState = new bytes((uint256(c.nState) + 7) / 8);
        p = 0;
        li = 0;
        while (p < nl.length) {
            if (uint8(nl[p]) == 0) {
                p += 7;
            } else {
                if (s[_u24(nl, p + 1)] == 1) newState[li / 8] |= bytes1(uint8(1 << (li % 8)));
                li++;
                p += 4;
            }
        }
        uint256 nOut = c.nOut;
        out = new bytes((nOut + 7) / 8);
        for (uint256 i; i < nOut; ++i) {
            if (s[nSig - nOut + i] == 1) out[i / 8] |= bytes1(uint8(1 << (i % 8)));
        }
    }
}

/// @notice Answers circuitInfo like the real circuits, then reverts on every eval/step (GRD-4 tests).
contract DeadProcessor {
    function eval(uint256, bytes calldata) external pure returns (bytes memory) {
        revert("dead");
    }

    function step(uint256, bytes calldata, bytes calldata) external pure returns (bytes memory, bytes memory) {
        revert("dead");
    }
}
