// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {MarketParams} from "../../src/interfaces/External.sol";

contract MockERC20 {
    string public name;
    string public symbol;
    uint8 public decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n, string memory s, uint8 d) {
        name = n;
        symbol = s;
        decimals = d;
    }

    function mint(address to, uint256 a) public {
        balanceOf[to] += a;
        totalSupply += a;
    }

    function burn(address from, uint256 a) public {
        balanceOf[from] -= a;
        totalSupply -= a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        uint256 al = allowance[f][msg.sender];
        if (al != type(uint256).max) allowance[f][msg.sender] = al - a;
        balanceOf[f] -= a;
        balanceOf[to] += a;
        return true;
    }
}

/// @notice ERC-4626 with share accounting; `addYield` mints assets into the vault.
contract MockVault is MockERC20 {
    MockERC20 public immutable assetToken;
    bool public v2Limits;
    uint256 public liquidity = type(uint256).max;

    constructor(MockERC20 a) MockERC20("Vault USDC", "vUSDC", 18) {
        assetToken = a;
    }

    function asset() external view returns (address) {
        return address(assetToken);
    }

    function totalAssets() public view returns (uint256) {
        return assetToken.balanceOf(address(this));
    }

    function convertToShares(uint256 a) public view returns (uint256) {
        return totalSupply == 0 ? a * 1e12 : a * totalSupply / totalAssets();
    }

    function convertToAssets(uint256 s) public view returns (uint256) {
        return totalSupply == 0 ? s / 1e12 : s * totalAssets() / totalSupply;
    }

    function previewWithdraw(uint256 a) public view returns (uint256) {
        if (totalSupply == 0) return a * 1e12;
        uint256 ta = totalAssets();
        return (a * totalSupply + ta - 1) / ta;
    }

    function maxWithdraw(address o) external view returns (uint256) {
        if (v2Limits) return 0;
        uint256 assets = previewRedeem(balanceOf[o]);
        return assets < liquidity ? assets : liquidity;
    }

    function previewRedeem(uint256 shares) public view returns (uint256) {
        return convertToAssets(shares);
    }

    function setLimits(bool v2Limits_, uint256 liquidity_) external {
        v2Limits = v2Limits_;
        liquidity = liquidity_;
    }

    function deposit(uint256 a, address r) external returns (uint256 s) {
        s = convertToShares(a);
        assetToken.transferFrom(msg.sender, address(this), a);
        mint(r, s);
    }

    function withdraw(uint256 a, address r, address o) external returns (uint256 s) {
        require(a <= liquidity);
        s = previewWithdraw(a);
        _spend(o, s);
        burn(o, s);
        assetToken.transfer(r, a);
    }

    function redeem(uint256 s, address r, address o) external returns (uint256 a) {
        a = previewRedeem(s);
        require(a <= liquidity);
        _spend(o, s);
        burn(o, s);
        assetToken.transfer(r, a);
    }

    function _spend(address o, uint256 s) internal {
        if (msg.sender == o) return;
        uint256 al = allowance[o][msg.sender];
        if (al != type(uint256).max) allowance[o][msg.sender] = al - s;
    }

    function addYield(uint256 a) external {
        assetToken.mint(address(this), a);
    }
}

contract MockFeed {
    uint8 public decimals = 8;
    int256 public answer;
    uint256 public updatedAt;

    function set(int256 a) external {
        answer = a;
        updatedAt = block.timestamp;
    }

    function setUpdatedAt(uint256 t) external {
        updatedAt = t;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, answer, updatedAt, updatedAt, 1);
    }
}

contract MockMorphoOracle {
    uint256 public price;

    function set(uint256 p) external {
        price = p;
    }
}

interface IRepayCallback {
    function onMorphoRepay(uint256 assets, bytes calldata data) external;
}

interface IOracleLike {
    function price() external view returns (uint256);
}

/// @notice Morpho Blue stand-in: one market, virtual-share math as in Morpho, health checks, callbacks.
contract MockMorpho {
    struct Pos {
        uint256 supplyShares;
        uint128 borrowShares;
        uint128 collateral;
    }

    struct Mkt {
        uint128 totalSupplyAssets;
        uint128 totalSupplyShares;
        uint128 totalBorrowAssets;
        uint128 totalBorrowShares;
        uint128 lastUpdate;
        uint128 fee;
    }

    mapping(bytes32 => mapping(address => Pos)) public positions;
    mapping(bytes32 => Mkt) public markets;
    mapping(address => mapping(address => bool)) public isAuthorized;

    function id(MarketParams memory mp) public pure returns (bytes32) {
        return keccak256(abi.encode(mp));
    }

    function position(bytes32 i, address u) external view returns (uint256, uint128, uint128) {
        Pos memory p = positions[i][u];
        return (p.supplyShares, p.borrowShares, p.collateral);
    }

    function market(bytes32 i) external view returns (uint128, uint128, uint128, uint128, uint128, uint128) {
        Mkt memory m = markets[i];
        return (m.totalSupplyAssets, m.totalSupplyShares, m.totalBorrowAssets, m.totalBorrowShares, m.lastUpdate, m.fee);
    }

    function setAuthorization(address a, bool v) external {
        isAuthorized[msg.sender][a] = v;
    }

    function accrueInterest(MarketParams memory) external {}

    /// @notice Test helper: interest accrues to every borrower pro rata.
    function addInterest(MarketParams memory mp, uint128 a) external {
        markets[id(mp)].totalBorrowAssets += a;
    }

    function _auth(address onBehalf) internal view {
        require(msg.sender == onBehalf || isAuthorized[onBehalf][msg.sender], "unauthorized");
    }

    function toAssetsUp(uint256 s, uint256 ta, uint256 ts) internal pure returns (uint256) {
        return (s * (ta + 1) + (ts + 1e6) - 1) / (ts + 1e6);
    }

    function toAssetsDown(uint256 s, uint256 ta, uint256 ts) internal pure returns (uint256) {
        return s * (ta + 1) / (ts + 1e6);
    }

    function toSharesUp(uint256 a, uint256 ta, uint256 ts) internal pure returns (uint256) {
        return (a * (ts + 1e6) + (ta + 1) - 1) / (ta + 1);
    }

    function toSharesDown(uint256 a, uint256 ta, uint256 ts) internal pure returns (uint256) {
        return a * (ts + 1e6) / (ta + 1);
    }

    function supplyCollateral(MarketParams memory mp, uint256 a, address onBehalf, bytes memory) external {
        positions[id(mp)][onBehalf].collateral += uint128(a);
        MockERC20(mp.collateralToken).transferFrom(msg.sender, address(this), a);
    }

    function withdrawCollateral(MarketParams memory mp, uint256 a, address onBehalf, address r) external {
        _auth(onBehalf);
        positions[id(mp)][onBehalf].collateral -= uint128(a);
        require(isHealthy(mp, onBehalf), "insufficient collateral");
        MockERC20(mp.collateralToken).transfer(r, a);
    }

    function borrow(MarketParams memory mp, uint256 a, uint256, address onBehalf, address r)
        external
        returns (uint256, uint256)
    {
        _auth(onBehalf);
        Mkt storage m = markets[id(mp)];
        uint256 s = toSharesUp(a, m.totalBorrowAssets, m.totalBorrowShares);
        positions[id(mp)][onBehalf].borrowShares += uint128(s);
        m.totalBorrowShares += uint128(s);
        m.totalBorrowAssets += uint128(a);
        require(isHealthy(mp, onBehalf), "insufficient collateral");
        MockERC20(mp.loanToken).mint(r, a); // infinite liquidity
        return (a, s);
    }

    function repay(MarketParams memory mp, uint256 a, uint256 s, address onBehalf, bytes memory data)
        external
        returns (uint256, uint256)
    {
        Mkt storage m = markets[id(mp)];
        if (a > 0) s = toSharesDown(a, m.totalBorrowAssets, m.totalBorrowShares);
        else a = toAssetsUp(s, m.totalBorrowAssets, m.totalBorrowShares);
        positions[id(mp)][onBehalf].borrowShares -= uint128(s);
        m.totalBorrowShares -= uint128(s);
        m.totalBorrowAssets = a > m.totalBorrowAssets ? 0 : m.totalBorrowAssets - uint128(a);
        if (data.length > 0) IRepayCallback(msg.sender).onMorphoRepay(a, data);
        MockERC20(mp.loanToken).transferFrom(msg.sender, address(this), a);
        return (a, s);
    }

    function debtOf(MarketParams memory mp, address u) public view returns (uint256) {
        Mkt memory m = markets[id(mp)];
        return toAssetsUp(positions[id(mp)][u].borrowShares, m.totalBorrowAssets, m.totalBorrowShares);
    }

    function isHealthy(MarketParams memory mp, address u) public view returns (bool) {
        uint256 debt = debtOf(mp, u);
        if (debt == 0) return true;
        uint256 maxBorrow = uint256(positions[id(mp)][u].collateral) * IOracleLike(mp.oracle).price() / 1e36 * mp.lltv / 1e18;
        return debt <= maxBorrow;
    }
}

/// @notice DEX stand-in priced off the feeds (USDC = $1), minus a configurable haircut. Mints the output.
contract MockSwap {
    MockERC20 public immutable usdc;
    mapping(address => MockFeed) public feedOf;
    uint256 public haircutBps;
    bool public broken;

    constructor(MockERC20 usdc_) {
        usdc = usdc_;
    }

    function setFeed(address token, MockFeed f) external {
        feedOf[token] = f;
    }

    function setHaircut(uint256 bps) external {
        haircutBps = bps;
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function _fair(address tin, address tout, uint256 a) internal view returns (uint256) {
        if (tin == address(usdc)) {
            MockFeed f = feedOf[tout];
            return a * 10 ** MockERC20(tout).decimals() * 1e8 / (uint256(f.answer()) * 1e6);
        }
        MockFeed g = feedOf[tin];
        return a * uint256(g.answer()) * 1e6 / (1e8 * 10 ** MockERC20(tin).decimals());
    }

    function quote(address tin, address tout, uint256 a) public view returns (uint256) {
        require(!broken, "no liquidity");
        return _fair(tin, tout, a) * (10_000 - haircutBps) / 10_000;
    }

    function swap(address tin, address tout, uint256 a, uint256 minOut, address r) external returns (uint256 out) {
        out = quote(tin, tout, a);
        require(out >= minOut, "slippage");
        MockERC20(tin).transferFrom(msg.sender, address(this), a);
        MockERC20(tout).mint(r, out);
    }
}

/// @notice TapeSend hub stand-in: records each message as an event.
contract MockTapeSend {
    event Sent(uint256 indexed id, address circuits, uint256 tokenId, bytes32 indexed to, bytes32 ref, bytes payload);

    uint256 public count;

    function send(address circuits, uint256 tokenId, bytes32 to, bytes32 ref, bytes calldata payload)
        external
        returns (uint256 id)
    {
        id = ++count;
        emit Sent(id, circuits, tokenId, to, ref, payload);
    }
}
