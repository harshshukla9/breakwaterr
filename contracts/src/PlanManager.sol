// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {
    IERC20,
    IERC4626,
    IAggregatorV3,
    IMorpho,
    IMorphoOracle,
    ISwapAdapter,
    MarketParams
} from "./interfaces/External.sol";
import {GuardRouter} from "./GuardRouter.sol";
import {Pins} from "./libraries/Pins.sol";
import {GasGuard} from "./libraries/GasGuard.sol";
import {SafeTransfer} from "./libraries/SafeTransfer.sol";

/// @title PlanManager
/// @notice Plans, schedules, fees, cash out, trims and exits for Breakwater accounts.
///
///         Funds never sit here between transactions: each account keeps its own USDC vault shares, xStocks
///         and Morpho position. Accounts grant this contract an allowance on their vault shares and the
///         collateral token, and a Morpho authorization. Ticks and risk checks are permissionless; their
///         limits are the ones each account set for itself with `configure`.
///
///         Every risk-increasing action (scheduled buy, borrow) asks GuardRouter first. Exits (withdraw,
///         repay, closeAll) never do, so they work even when the processor, keeper or frontend is down.
contract PlanManager {
    using SafeTransfer for IERC20;

    uint256 internal constant BPS = 10_000;
    uint256 public constant DCA_FEE_BPS = 25; // 0.25% of each buy
    uint256 public constant ORIGINATION_FEE_BPS = 20; // 0.20% of each borrow
    uint256 public constant MAX_SLIPPAGE_BPS = 50;
    uint256 public constant DEVIATION_TRIP_BPS = 500; // oracle vs DEX > 5% trips the Breaker
    uint256 public constant ORACLE_GRACE = 10 minutes;
    uint256 public constant RETRY_DELAY = 30 minutes;
    uint256 public constant MAX_SESSION = 90 days;
    uint256 public constant MAX_ASSETS = 3;
    uint256 public constant TRIM_MARGIN_BPS = 100; // aim 1% of value below the target to absorb rounding

    uint8 public constant SKIP_FUNDS = 4;

    IERC20 public immutable usdc;
    IERC4626 public immutable vault;
    IMorpho public immutable morpho;
    GuardRouter public immutable guard;
    ISwapAdapter public immutable swapper;
    bytes32 public immutable marketId;
    uint256 public immutable usdcUnit; // 10 ** usdc.decimals()
    uint256 public immutable bucket; // $10 in USDC base units: C1 quantisation step
    uint256 public immutable maxTick; // largest tick amount C1 can express ($620)

    address public owner;
    address public treasury;
    MarketParams internal _market;

    struct Asset {
        IAggregatorV3 feed;
        uint32 heartbeat;
        uint8 decimals;
        uint128 minBuy; // minimum USDC per leg (EXE-3)
        bool listed;
    }

    struct Config {
        uint64 expiry; // keeper may run ticks until then
        uint128 maxPerTick; // USDC per tick, fee excluded
        uint8 profile; // Pins.SAFE / BALANCED / BOOST
    }

    struct Plan {
        address[3] tokens;
        uint16[3] weights; // basis points, sum 10_000
        uint8 n;
        bool hoursOnly;
        bool active;
        uint128 amount; // USDC per tick, fee excluded
        uint32 period;
        uint64 anchor;
        uint64 nextTick;
        uint64 ticks;
    }

    mapping(address token => Asset) public assets;
    mapping(address account => Config) public configOf;
    mapping(address account => Plan) internal _plans;

    bool transient _locked;
    bool transient _inTrim;

    event Configured(address indexed account, uint64 expiry, uint128 maxPerTick, uint8 profile);
    event Revoked(address indexed account);
    event Deposited(address indexed account, uint256 assets);
    event Withdrawn(address indexed account, uint256 assets);
    event PlanSet(address indexed account, address[3] tokens, uint16[3] weights, uint128 amount, uint32 period, uint64 nextTick, bool hoursOnly);
    event PlanPaused(address indexed account, bool paused);
    event PlanDeleted(address indexed account);
    event TickExecuted(address indexed account, uint64 indexed tick, uint256 spent, uint256 fee, uint64 nextTick);
    event TickSkipped(address indexed account, uint8 reason, uint64 nextTick);
    event Bought(address indexed account, address indexed token, uint256 usdcIn, uint256 amountOut);
    event LegFailed(address indexed account, address indexed token, uint256 usdcIn);
    event CashedOut(address indexed account, uint256 collateralSupplied, uint256 borrowed, uint256 fee, uint8 postLtv);
    event Boosted(address indexed account, uint256 borrowed, uint256 collateralBought, uint256 fee, uint8 postLtv);
    event Trimmed(address indexed account, uint8 target, uint8 ltvBefore, uint8 ltvAfter, uint256 repaidFromVault, uint256 collateralSold);
    event TrimIncomplete(address indexed account, bytes reason);
    event Repaid(address indexed account, uint256 assets);
    event Closed(address indexed account, uint256 collateralReturned, uint256 usdcReturned);
    event AssetListed(address indexed token, address feed, uint32 heartbeat, uint128 minBuy);
    event TreasurySet(address treasury);

    error NotOwner();
    error Locked();
    error BadPlan();
    error NoPlan();
    error NotDue(uint64 nextTick);
    error SessionExpired();
    error BadConfig();
    error GuardDenied(uint8 postLtv);
    error InsufficientCash(uint256 debt, uint256 cash);
    error OnlySelf();
    error UnexpectedCallback();

    modifier nonReentrant() {
        if (_locked) revert Locked();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(
        address owner_,
        address treasury_,
        IERC4626 vault_,
        IMorpho morpho_,
        MarketParams memory market_,
        GuardRouter guard_,
        ISwapAdapter swapper_
    ) {
        owner = owner_;
        treasury = treasury_;
        vault = vault_;
        usdc = IERC20(vault_.asset());
        if (market_.loanToken != address(usdc)) revert BadConfig();
        morpho = morpho_;
        _market = market_;
        marketId = keccak256(abi.encode(market_));
        guard = guard_;
        swapper = swapper_;
        usdcUnit = 10 ** usdc.decimals();
        bucket = 10 * usdcUnit;
        maxTick = 62 * bucket;
    }

    // =============================================================================================
    // Account setup
    // =============================================================================================

    /// @notice The account's own limits. The keeper can never spend more than maxPerTick per tick.
    function configure(uint64 expiry, uint128 maxPerTick, uint8 profile) external {
        if (expiry > block.timestamp + MAX_SESSION || profile > Pins.BOOST) revert BadConfig();
        configOf[msg.sender] = Config(expiry, maxPerTick, profile);
        emit Configured(msg.sender, expiry, maxPerTick, profile);
    }

    /// @notice One transaction stops all keeper activity for this account (ACC-2).
    function revoke() external {
        delete configOf[msg.sender];
        _plans[msg.sender].active = false;
        emit Revoked(msg.sender);
    }

    /// @notice Idle cash goes straight into the vault, owned by the account (YLD-1).
    function deposit(uint256 amount) external nonReentrant {
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        usdc.forceApprove(address(vault), amount);
        vault.deposit(amount, msg.sender);
        emit Deposited(msg.sender, amount);
    }

    // =============================================================================================
    // Plans
    // =============================================================================================

    function setPlan(
        address[] calldata tokens,
        uint16[] calldata weights,
        uint128 amount,
        uint32 period,
        uint64 firstTick,
        bool hoursOnly
    ) external {
        uint256 n = tokens.length;
        if (n == 0 || n > MAX_ASSETS || weights.length != n) revert BadPlan();
        if (period != 1 days && period != 7 days && period != 14 days) revert BadPlan();
        if (amount == 0 || amount > maxTick) revert BadPlan();
        Plan storage p = _plans[msg.sender];
        uint256 sum;
        for (uint256 i; i < MAX_ASSETS; ++i) {
            if (i < n) {
                Asset memory a = assets[tokens[i]];
                if (!a.listed || weights[i] == 0) revert BadPlan();
                for (uint256 j; j < i; ++j) {
                    if (tokens[j] == tokens[i]) revert BadPlan();
                }
                if (uint256(amount) * weights[i] / BPS < a.minBuy) revert BadPlan();
                sum += weights[i];
                p.tokens[i] = tokens[i];
                p.weights[i] = weights[i];
            } else {
                p.tokens[i] = address(0);
                p.weights[i] = 0;
            }
        }
        if (sum != BPS) revert BadPlan();
        uint64 first = firstTick < block.timestamp ? uint64(block.timestamp) : firstTick;
        p.n = uint8(n);
        p.amount = amount;
        p.period = period;
        p.anchor = first;
        p.nextTick = first;
        p.hoursOnly = hoursOnly;
        p.active = true;
        emit PlanSet(msg.sender, p.tokens, p.weights, amount, period, first, hoursOnly);
    }

    function pausePlan(bool paused_) external {
        Plan storage p = _plans[msg.sender];
        if (p.n == 0) revert NoPlan();
        p.active = !paused_;
        emit PlanPaused(msg.sender, paused_);
    }

    function deletePlan() external {
        delete _plans[msg.sender];
        emit PlanDeleted(msg.sender);
    }

    function planOf(address account) external view returns (Plan memory) {
        return _plans[account];
    }

    function tickCost(uint256 amount) public pure returns (uint256 total, uint256 fee) {
        fee = amount * DCA_FEE_BPS / BPS;
        total = amount + fee;
    }

    /// @notice Permissionless. Runs a due tick once (EXE-1). A guard denial skips the tick and retries later
    ///         instead of reverting (EXE-2), so the decision is recorded on-chain.
    function executeTick(address account) external nonReentrant {
        Plan storage p = _plans[account];
        if (!p.active) revert NoPlan();
        if (block.timestamp < p.nextTick) revert NotDue(p.nextTick);
        Config memory c = configOf[account];
        if (c.expiry <= block.timestamp) revert SessionExpired();

        uint256 amount = p.amount;
        (uint256 total, uint256 fee) = tickCost(amount);
        if (_vaultCash(account) < total) {
            _skipFunds(account, p);
            return;
        }

        Legs memory legs = _quoteLegs(p, amount);
        (bool allow, uint8 reason) = guard.tradeCheck(
            account, _bucketUp(amount), _bucketDown(c.maxPerTick), legs.fresh, legs.slipOk, legs.tripDev, p.hoursOnly
        );
        if (!allow) {
            uint64 retry = uint64(block.timestamp + RETRY_DELAY);
            p.nextTick = retry;
            emit TickSkipped(account, reason, retry);
            return;
        }

        if (!_tryVaultWithdraw(account, total)) {
            _skipFunds(account, p);
            return;
        }
        usdc.safeTransfer(treasury, fee);
        for (uint256 i; i < p.n; ++i) {
            _buyLeg(account, p.tokens[i], legs.amountIn[i], legs.minOut[i]);
        }
        _sweep(account);
        p.ticks += 1;
        p.nextTick = _nextAligned(p);
        emit TickExecuted(account, p.ticks, total, fee, p.nextTick);
    }

    function _skipFunds(address account, Plan storage p) internal {
        p.nextTick = _nextAligned(p);
        emit TickSkipped(account, SKIP_FUNDS, p.nextTick);
    }

    struct Legs {
        uint256[3] amountIn;
        uint256[3] minOut;
        bool fresh;
        bool slipOk;
        bool tripDev;
    }

    /// @dev Splits the tick by weight (last leg takes the rounding remainder) and checks each leg's
    ///      oracle freshness, DEX quote against oracle-minus-slippage, and oracle/DEX deviation.
    function _quoteLegs(Plan storage p, uint256 amount) internal returns (Legs memory l) {
        l.fresh = true;
        l.slipOk = true;
        uint256 spent;
        uint256 n = p.n;
        for (uint256 i; i < n; ++i) {
            uint256 a = i + 1 == n ? amount - spent : amount * p.weights[i] / BPS;
            spent += a;
            l.amountIn[i] = a;
            (uint256 fair, bool f) = _oracleOut(p.tokens[i], a);
            l.fresh = l.fresh && f;
            l.minOut[i] = fair * (BPS - MAX_SLIPPAGE_BPS) / BPS;
            uint256 q;
            uint256 g = gasleft();
            try swapper.quote(address(usdc), p.tokens[i], a) returns (uint256 q_) {
                q = q_;
            } catch {
                GasGuard.check(g);
            }
            if (q < l.minOut[i] || q == 0) l.slipOk = false;
            if (q > 0 && fair > 0 && _deviates(q, fair)) l.tripDev = true; // a failed quote only skips
        }
    }

    function _buyLeg(address account, address token, uint256 amountIn, uint256 minOut) internal {
        usdc.forceApprove(address(swapper), amountIn);
        uint256 g = gasleft();
        try swapper.swap(address(usdc), token, amountIn, minOut, account) returns (uint256 out) {
            emit Bought(account, token, amountIn, out);
        } catch {
            GasGuard.check(g);
            usdc.forceApprove(address(swapper), 0);
            emit LegFailed(account, token, amountIn);
        }
    }

    // =============================================================================================
    // Cash out and risk
    // =============================================================================================

    /// @notice Supply `collateral` of the market's xStock (optional) and borrow `amount` USDC to the account.
    ///         LeverageGuard must allow the post-action LTV (BRW-1).
    function cashOut(uint256 collateral, uint256 amount) external nonReentrant {
        address account = msg.sender;
        MarketParams memory mp = _market;
        morpho.accrueInterest(mp);
        if (collateral > 0) {
            IERC20(mp.collateralToken).safeTransferFrom(account, address(this), collateral);
            IERC20(mp.collateralToken).forceApprove(address(morpho), collateral);
            morpho.supplyCollateral(mp, collateral, account, "");
        }
        (uint256 debt,, uint256 value) = _position(account);
        uint256 fee = amount * ORIGINATION_FEE_BPS / BPS;
        uint8 cur = _ltvPct(debt, value);
        uint8 post = _ltvPct(debt + amount + fee, value);
        (, bool fresh) = _oracleOut(mp.collateralToken, 0);
        (bool allow,,) = guard.leverageCheck(account, cur, post, configOf[account].profile, fresh);
        if (!allow) revert GuardDenied(post);
        if (amount > 0) {
            morpho.borrow(mp, amount + fee, 0, account, address(this));
            usdc.safeTransfer(treasury, fee);
            usdc.safeTransfer(account, amount);
        }
        emit CashedOut(account, collateral, amount, fee, post);
    }

    /// @notice Boost (BRW-2): borrow `amount` USDC, buy the market's xStock with it and supply that as collateral,
    ///         in one transaction. TradeGuard gates the purchase as a market-hours-only trade (so CLOSING_SOON and
    ///         CLOSED are refused, as are stale prices, bad quotes, a tripped breaker and amounts over the per-tick
    ///         cap); LeverageGuard then caps the post-action LTV at the Boost limit, 23% on weekdays: 1.3x exposure.
    function boost(uint256 amount) external nonReentrant {
        address account = msg.sender;
        Config memory c = configOf[account];
        if (c.profile != Pins.BOOST || amount == 0) revert BadConfig();
        MarketParams memory mp = _market;
        morpho.accrueInterest(mp);

        (uint256 fair, bool fresh) = _oracleOut(mp.collateralToken, amount);
        uint256 minOut = fair * (BPS - MAX_SLIPPAGE_BPS) / BPS;
        uint256 q;
        uint256 g = gasleft();
        try swapper.quote(address(usdc), mp.collateralToken, amount) returns (uint256 q_) {
            q = q_;
        } catch {
            GasGuard.check(g);
        }
        bool slipOk = q > 0 && q >= minOut;
        (bool trade,) = guard.tradeCheck(
            account,
            _bucketUp(amount),
            _bucketDown(c.maxPerTick),
            fresh,
            slipOk,
            q > 0 && fair > 0 && _deviates(q, fair),
            true
        );
        if (!trade) revert GuardDenied(0);

        uint256 fee = amount * ORIGINATION_FEE_BPS / BPS;
        (uint256 debt,, uint256 value) = _position(account);
        // value the new collateral at the guaranteed minimum, so the guard sees the worst case
        uint256 added = minOut * IMorphoOracle(mp.oracle).price() / 1e36;
        uint8 post = _ltvPct(debt + amount + fee, value + added);
        (bool allow,,) = guard.leverageCheck(account, _ltvPct(debt, value), post, Pins.BOOST, fresh);
        if (!allow) revert GuardDenied(post);

        morpho.borrow(mp, amount + fee, 0, account, address(this));
        usdc.safeTransfer(treasury, fee);
        usdc.forceApprove(address(swapper), amount);
        uint256 out = swapper.swap(address(usdc), mp.collateralToken, amount, minOut, address(this));
        IERC20(mp.collateralToken).forceApprove(address(morpho), out);
        morpho.supplyCollateral(mp, out, account, "");
        (uint256 d2,, uint256 v2) = _position(account);
        emit Boosted(account, amount, out, fee, _ltvPct(d2, v2));
    }

    /// @notice Permissionless (GRD-2). If LeverageGuard orders FORCE_DELEVER, repay from vault cash first,
    ///         then sell the smallest collateral slice that reaches the target LTV.
    function checkRisk(address account) external nonReentrant returns (bool trimmed) {
        MarketParams memory mp = _market;
        morpho.accrueInterest(mp);
        (uint256 debt,, uint256 value) = _position(account);
        if (debt == 0) return false;
        uint8 cur = _ltvPct(debt, value);
        (, bool fresh) = _oracleOut(mp.collateralToken, 0);
        (, bool force, uint8 target) = guard.leverageCheck(account, cur, cur, configOf[account].profile, fresh);
        if (!force) return false;
        uint256 pct = target == Pins.TARGET_TRIM_25 ? 25 : target == Pins.TARGET_TRIM_15 ? 15 : 0;
        (uint256 fromVault, uint256 sold) = _delever(account, debt, value, pct);
        (uint256 d2,, uint256 v2) = _position(account);
        emit Trimmed(account, target, cur, _ltvPct(d2, v2), fromVault, sold);
        return true;
    }

    // =============================================================================================
    // Exits: never gated (GRD-4). The account can also call the vault and Morpho directly.
    // =============================================================================================

    function withdraw(uint256 amount) external nonReentrant {
        vault.withdraw(amount, msg.sender, msg.sender);
        emit Withdrawn(msg.sender, amount);
    }

    /// @notice Repay from the account's wallet USDC. Amounts at or above the debt close it exactly.
    function repay(uint256 amount) external nonReentrant {
        address account = msg.sender;
        MarketParams memory mp = _market;
        morpho.accrueInterest(mp);
        (uint256 debt,,) = _position(account);
        if (amount >= debt) {
            usdc.safeTransferFrom(account, address(this), debt);
            usdc.forceApprove(address(morpho), debt);
            (, uint128 shares,) = morpho.position(marketId, account);
            morpho.repay(mp, 0, shares, account, "");
            amount = debt;
        } else {
            usdc.safeTransferFrom(account, address(this), amount);
            usdc.forceApprove(address(morpho), amount);
            morpho.repay(mp, amount, 0, account, "");
        }
        _sweep(account);
        emit Repaid(account, amount);
    }

    /// @notice One click: repay all debt (from vault cash, or by selling collateral if `sellCollateral`),
    ///         return all collateral, redeem all vault shares to the wallet, stop the plan.
    function closeAll(bool sellCollateral) external nonReentrant {
        address account = msg.sender;
        MarketParams memory mp = _market;
        _plans[account].active = false;
        morpho.accrueInterest(mp);
        (uint256 debt,, uint256 value) = _position(account);
        if (debt > 0) {
            if (sellCollateral) {
                _delever(account, debt, value, 0);
            } else {
                uint256 cash = _vaultCash(account);
                if (cash < debt) revert InsufficientCash(debt, cash);
                vault.withdraw(debt, address(this), account);
                _repayFromVault(account, debt, true);
            }
        }
        (,, uint128 coll) = morpho.position(marketId, account);
        if (coll > 0) morpho.withdrawCollateral(mp, coll, account, account);
        uint256 shares = vault.balanceOf(account);
        uint256 out;
        if (shares > 0) out = vault.redeem(shares, account, account);
        emit Closed(account, coll, out);
    }

    // =============================================================================================
    // Trim internals
    // =============================================================================================

    function _delever(address account, uint256 debt, uint256 value, uint256 pct)
        internal
        returns (uint256 fromVault, uint256 sold)
    {
        // aim a little under the target so rounding and swap slippage still land at or below it
        uint256 tBps = pct * 100 > TRIM_MARGIN_BPS ? pct * 100 - TRIM_MARGIN_BPS : 0;
        uint256 desired = value * tBps / BPS;
        if (debt <= desired) return (0, 0);
        uint256 cash = _vaultCash(account);
        uint256 need = debt - desired;
        fromVault = need < cash ? need : cash;
        if (fromVault > 0) {
            if (_tryVaultWithdraw(account, fromVault)) {
                _repayFromVault(account, fromVault, fromVault == debt);
            } else {
                fromVault = 0;
            }
        }
        uint256 rem = debt - fromVault;
        if (rem <= desired) return (fromVault, 0);

        // USDC to raise by selling collateral so that (rem - x) / (value - x) = tBps
        uint256 x = tBps == 0 ? rem : _ceilDiv(rem * BPS - tBps * value, BPS - tBps);
        if (x > rem) x = rem;
        uint256 price = IMorphoOracle(_market.oracle).price();
        sold = _ceilDiv(x * 1e36, price);
        sold = _ceilDiv(sold * BPS, BPS - MAX_SLIPPAGE_BPS);
        (,, uint128 coll) = morpho.position(marketId, account);
        if (sold > coll) sold = coll;
        uint256 g = gasleft();
        try this.sellAndRepay(account, sold, x, pct == 0) {}
        catch (bytes memory reason) {
            GasGuard.check(g);
            sold = 0;
            emit TrimIncomplete(account, reason);
        }
    }

    function _repayFromVault(address account, uint256 amount, bool full) internal {
        MarketParams memory mp = _market;
        usdc.forceApprove(address(morpho), amount);
        if (full) {
            (, uint128 shares,) = morpho.position(marketId, account);
            morpho.repay(mp, 0, shares, account, "");
        } else {
            morpho.repay(mp, amount, 0, account, "");
        }
        _sweep(account);
    }

    function _tryVaultWithdraw(address account, uint256 amount) internal returns (bool) {
        uint256 g = gasleft();
        try vault.withdraw(amount, address(this), account) returns (uint256) {
            return true;
        } catch {
            GasGuard.check(g);
            return false;
        }
    }

    /// @dev External so a failed sale (thin liquidity) can be caught and the vault repayment kept.
    function sellAndRepay(address account, uint256 collateral, uint256 repayAssets, bool full) external {
        if (msg.sender != address(this)) revert OnlySelf();
        MarketParams memory mp = _market;
        _inTrim = true;
        bytes memory data = abi.encode(account, collateral);
        if (full) {
            (, uint128 shares,) = morpho.position(marketId, account);
            morpho.repay(mp, 0, shares, account, data);
        } else {
            morpho.repay(mp, repayAssets, 0, account, data);
        }
        _inTrim = false;
        _sweep(account);
    }

    /// @notice Morpho repay callback: debt is already reduced, so withdrawing the collateral to sell is safe.
    function onMorphoRepay(uint256 assets_, bytes calldata data) external {
        if (msg.sender != address(morpho) || !_inTrim) revert UnexpectedCallback();
        (address account, uint256 collateral) = abi.decode(data, (address, uint256));
        MarketParams memory mp = _market;
        morpho.withdrawCollateral(mp, collateral, account, address(this));
        IERC20(mp.collateralToken).forceApprove(address(swapper), collateral);
        swapper.swap(mp.collateralToken, address(usdc), collateral, assets_, address(this));
        usdc.forceApprove(address(morpho), assets_);
    }

    // =============================================================================================
    // Views
    // =============================================================================================

    function market() external view returns (MarketParams memory) {
        return _market;
    }

    struct AccountView {
        uint256 debt;
        uint256 collateral;
        uint256 collateralValue;
        uint8 ltvPct;
        uint256 liquidationPrice; // Morpho oracle units (1e36-scaled loan per collateral unit)
        uint256 vaultAssets;
        uint8 marketState;
        bool breakerPaused;
        Config config;
        Plan plan;
    }

    function accountView(address account) external view returns (AccountView memory v) {
        (v.debt, v.collateral, v.collateralValue) = _position(account);
        v.ltvPct = _ltvPct(v.debt, v.collateralValue);
        if (v.collateral > 0 && v.debt > 0) {
            v.liquidationPrice = _ceilDiv(v.debt * 1e36, v.collateral * _market.lltv / 1e18);
        }
        v.vaultAssets = _vaultAssets(account);
        v.marketState = guard.marketState();
        v.breakerPaused = guard.paused();
        v.config = configOf[account];
        v.plan = _plans[account];
    }

    function _vaultAssets(address account) internal view returns (uint256) {
        uint256 shares = vault.balanceOf(account);
        return shares == 0 ? 0 : vault.previewRedeem(shares);
    }

    function _vaultCash(address account) internal view returns (uint256) {
        uint256 cash = vault.maxWithdraw(account);
        // Morpho Vault V2 always reports zero, even if its liquidity adapter can fund the withdrawal.
        return cash == 0 ? _vaultAssets(account) : cash;
    }

    /// @notice Debt (rounded up, as Morpho charges a full repay), collateral units, collateral value in USDC.
    function _position(address account) internal view returns (uint256 debt, uint256 collateral, uint256 value) {
        (, uint128 bShares, uint128 coll) = morpho.position(marketId, account);
        (,, uint128 tba, uint128 tbs,,) = morpho.market(marketId);
        debt = _ceilDiv(uint256(bShares) * (uint256(tba) + 1), uint256(tbs) + 1e6);
        collateral = coll;
        value = coll == 0 ? 0 : uint256(coll) * IMorphoOracle(_market.oracle).price() / 1e36;
    }

    function _ltvPct(uint256 debt, uint256 value) internal pure returns (uint8) {
        if (debt == 0) return 0;
        if (value == 0) return 127;
        uint256 p = _ceilDiv(debt * 100, value);
        return p > 127 ? 127 : uint8(p);
    }

    /// @return out tokens worth `usdcIn` at the feed price; fresh whether the feed is within heartbeat + grace
    function _oracleOut(address token, uint256 usdcIn) internal view returns (uint256 out, bool fresh) {
        Asset memory a = assets[token];
        if (address(a.feed) == address(0)) return (0, false);
        uint256 g = gasleft();
        try a.feed.latestRoundData() returns (uint80, int256 answer, uint256, uint256 updatedAt, uint80) {
            if (answer <= 0) return (0, false);
            fresh = updatedAt + a.heartbeat + ORACLE_GRACE >= block.timestamp;
            out = usdcIn * (10 ** a.decimals) * (10 ** a.feed.decimals()) / (uint256(answer) * usdcUnit);
        } catch {
            GasGuard.check(g);
            return (0, false);
        }
    }

    function _deviates(uint256 q, uint256 fair) internal pure returns (bool) {
        uint256 diff = q > fair ? q - fair : fair - q;
        return diff * BPS > fair * DEVIATION_TRIP_BPS;
    }

    function _bucketUp(uint256 amount) internal view returns (uint8) {
        uint256 q = _ceilDiv(amount, bucket);
        return q > 63 ? 63 : uint8(q);
    }

    /// @dev Saturates at 62 so a saturated amount (63) can never pass amt <= cap.
    function _bucketDown(uint256 amount) internal view returns (uint8) {
        uint256 q = amount / bucket;
        return q > 62 ? 62 : uint8(q);
    }

    function _nextAligned(Plan storage p) internal view returns (uint64) {
        if (block.timestamp < p.anchor) return p.anchor;
        uint256 k = (block.timestamp - p.anchor) / p.period + 1;
        return uint64(p.anchor + k * p.period);
    }

    /// @dev Any USDC left here (unspent leg, swap surplus) goes back to the account's vault position.
    function _sweep(address account) internal {
        uint256 bal = usdc.balanceOf(address(this));
        if (bal == 0) return;
        usdc.forceApprove(address(vault), bal);
        vault.deposit(bal, account);
    }

    function _ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }

    // =============================================================================================
    // Admin
    // =============================================================================================

    function listAsset(address token, IAggregatorV3 feed, uint32 heartbeat, uint128 minBuy) external {
        if (msg.sender != owner) revert NotOwner();
        assets[token] = Asset(feed, heartbeat, IERC20(token).decimals(), minBuy, true);
        emit AssetListed(token, address(feed), heartbeat, minBuy);
    }

    function setTreasury(address treasury_) external {
        if (msg.sender != owner) revert NotOwner();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }
}
