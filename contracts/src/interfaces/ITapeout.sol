// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The subset of a TapeOut processor that Breakwater uses. Netlists follow TAP-02:
///         NAND = 0x00 a:u24 b:u24, LATCH = 0x01 d:u24; signals 0/1 are constants, then inputs, then elements;
///         outputs are the last nOut signals; bit vectors are packed LSB first.
interface ITapeoutProcessor {
    function TAPEOUT_FEE() external view returns (uint256);
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256);
    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);
    function netlist(uint256 id) external view returns (bytes memory);
    /// @dev Reverts for circuits with LATCH state; use step.
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory outputs);
    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs);
    function transistors() external view returns (address);
    function ownerOf(uint256 id) external view returns (address);
}

/// @notice ERC-1155 transistor token of a processor: id 0 = NAND, id 1 = LATCH. Tape-out consumes them.
interface ITapeoutTransistors {
    function mint(uint256 id, uint256 amount) external payable;
    function mintPrice() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function balanceOf(address account, uint256 id) external view returns (uint256);
}
