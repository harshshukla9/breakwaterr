// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice X Layer mainnet (chain 196). TapeOut addresses as reported by the Fusebox repo (read 2026-11-13);
///         scripts and fork tests re-check them on chain before use. Morpho, vault, xStocks and feed addresses
///         come from the environment until they are verified (PRD "Verify on day 1 and 2").
library XLayer {
    uint256 internal constant CHAIN_ID = 196;
    address internal constant TAPEOUT_FACTORY = 0x1f09DAeFA827f02CBb40967cc91b259763760761;
    /// "OrderGuard": a TapeOut processor whose transistors are priced in OKB
    address internal constant PROCESSOR = 0x57F319CF056F72F48cF1dbb670F2A3DB007Aa355;
}

interface ITapeoutFactory {
    function isCPU(address cpu) external view returns (bool);
}
