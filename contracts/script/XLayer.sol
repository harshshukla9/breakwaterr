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
    /// Uniswap v3, from Uniswap's X Layer deployments page (read 2026-11-21); the fork test checks them.
    address internal constant UNIV3_FACTORY = 0x4B2ab38DBF28D31D467aA8993f6c2585981D6804;
    address internal constant UNIV3_QUOTER_V2 = 0xD1b797D92d87B688193A2B976eFc8D577D204343;
    address internal constant UNIV3_SWAP_ROUTER_02 = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    address internal constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
}

interface IPeripheryImmutableState {
    function factory() external view returns (address);
}

interface ITapeoutFactory {
    function isCPU(address cpu) external view returns (bool);
}
