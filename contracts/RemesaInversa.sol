// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// The parts of Remesa this contract reads: usernames, the Banxico reference, the margin cap and who administers.
interface IRemesa {
    function resolveKey(string calldata key) external view returns (address);
    function referenceRate() external view returns (uint256);
    function maxSpreadBps() external view returns (uint256);
    function reporter() external view returns (address);
}

/// Community remittance in the other direction, MX -> US: someone in Mexico pays pesos by SPEI and someone in the
/// US receives dollars by Zelle. The mirror of Remesa, in its own contract so the deployed Remesa (and everyone's
/// username) stays as it is. Usernames, the reference rate, the margin cap and the administrator come from Remesa.
/// It also rebalances the cashiers without an exchange: the MX cashier gets back pesos, the US cashier gets back
/// digital dollars. Fee: 0%.
contract RemesaInversa {
    enum Kind { US, MX }
    enum Status { None, Reserved, Assigned, Paid, Confirmed, Disputed, Expired } // same numbers as Remesa

    struct Cashier {
        Kind kind;
        bool registered;
        bool active;
        // MX: MXN it asks per digital USD (it sells them; lower is better for the user).
        // US: Zelle USD it pays per digital USD (it buys them; higher is better for the user). Scaled by RATE_SCALE.
        uint256 rate;
        uint256 maxAmount; // max digital USD per transfer (18 decimals)
        uint256 collateral;
        uint256 locked;
        uint256 withdrawAmount;
        uint256 withdrawAt;
        uint32 successCount;
        uint32 failCount;
        string bankInfo; // where users pay this cashier (bank for SPEI) / how it pays (Zelle)
    }

    struct Transfer {
        address sender; // in Mexico
        address recipient; // in the US
        address cashierMX; // receives the SPEI, gives the digital USD
        address cashierUS; // pays the Zelle, receives the digital USD
        uint256 amountMXN; // what the sender pays by SPEI (18 decimals)
        uint256 usdtAmount; // digital USD that crosses the border
        uint256 amountUSD; // what the recipient gets by Zelle (18 decimals)
        uint64 deadline; // reservation expiry while Reserved, payment deadline while Assigned
        uint64 paidAt;
        uint64 createdAt;
        Status status;
        string folio; // Zelle confirmation
    }

    uint256 public constant RATE_SCALE = 1e6;
    uint256 public constant RESERVE_TTL = 15 minutes;
    uint256 public constant PAY_TTL = 15 minutes;
    uint256 public constant AUTO_RELEASE = 24 hours;
    uint256 public constant WITHDRAW_DELAY = 2 minutes; // demo value; production: 48 hours
    uint256 public constant MAX_OPEN_RESERVATIONS = 3;

    IERC20 public immutable token;
    IRemesa public immutable remesa;

    mapping(address => bool) public approved;
    mapping(address => Cashier) public cashiers;
    address[] private cashierAddrs;
    mapping(uint256 => Transfer) public transfers;
    uint256 public nextId;
    mapping(address => uint256) public usdBalance; // simulated bank: credited on Paid
    mapping(address => uint256) public openReservations;
    mapping(address => uint256[]) private movements;

    event CashierApproved(address indexed cashier, bool approved);
    event CashierRegistered(address indexed cashier, Kind kind, uint256 rate, uint256 maxAmount);
    event CollateralDeposited(address indexed cashier, uint256 amount);
    event WithdrawRequested(address indexed cashier, uint256 amount, uint256 availableAt);
    event CollateralWithdrawn(address indexed cashier, uint256 amount);
    event QuoteUpdated(address indexed cashier, uint256 rate, uint256 maxAmount);
    event ActiveChanged(address indexed cashier, bool active);
    event Reserved(uint256 indexed id, address indexed sender, address indexed cashierMX, uint256 amountMXN, uint256 usdtAmount, uint256 expiresAt);
    event Created(uint256 indexed id, address indexed cashierMX, uint256 usdtAmount);
    event Assigned(uint256 indexed id, address indexed cashierUS, uint256 amountUSD, uint256 deadline);
    event Paid(uint256 indexed id, address indexed cashierUS, string folio);
    event Confirmed(uint256 indexed id, bool auto_);
    event Disputed(uint256 indexed id);
    event Expired(uint256 indexed id);
    event Reassigned(uint256 indexed id, address indexed oldCashier, address indexed newCashier);

    error NotReporter();
    error NotApproved();
    error NotCashier();
    error AlreadyRegistered();
    error InvalidAmount();
    error InsufficientFree();
    error TooEarly();
    error TooLate();
    error BadStatus();
    error NotAllowed();
    error UnknownKey();
    error NoCashierAvailable();
    error TooManyReservations();
    error TransferFailed();

    modifier onlyReporter() {
        if (msg.sender != remesa.reporter()) revert NotReporter();
        _;
    }

    modifier onlyCashier() {
        if (!cashiers[msg.sender].registered) revert NotCashier();
        _;
    }

    constructor(IERC20 token_, IRemesa remesa_) {
        token = token_;
        remesa = remesa_;
    }

    // ---------- cashiers ----------

    function approveCashier(address cashier, bool ok) external onlyReporter {
        approved[cashier] = ok;
        emit CashierApproved(cashier, ok);
    }

    function registerCashier(Kind kind, uint256 rate, uint256 maxAmount, string calldata bankInfo) external {
        if (!approved[msg.sender]) revert NotApproved();
        Cashier storage c = cashiers[msg.sender];
        if (c.registered) revert AlreadyRegistered();
        if (rate == 0 || maxAmount == 0) revert InvalidAmount();
        c.kind = kind;
        c.registered = true;
        c.active = true;
        c.rate = rate;
        c.maxAmount = maxAmount;
        c.bankInfo = bankInfo;
        cashierAddrs.push(msg.sender);
        emit CashierRegistered(msg.sender, kind, rate, maxAmount);
    }

    function depositCollateral(uint256 amount) external onlyCashier {
        if (amount == 0) revert InvalidAmount();
        if (!token.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        cashiers[msg.sender].collateral += amount;
        emit CollateralDeposited(msg.sender, amount);
    }

    function requestWithdraw(uint256 amount) external onlyCashier {
        Cashier storage c = cashiers[msg.sender];
        if (amount == 0 || amount > c.collateral - c.locked) revert InsufficientFree();
        c.withdrawAmount = amount;
        c.withdrawAt = block.timestamp + WITHDRAW_DELAY;
        emit WithdrawRequested(msg.sender, amount, c.withdrawAt);
    }

    function withdrawCollateral() external onlyCashier {
        Cashier storage c = cashiers[msg.sender];
        if (c.withdrawAmount == 0 || block.timestamp < c.withdrawAt) revert TooEarly();
        uint256 amount = c.withdrawAmount;
        if (amount > c.collateral - c.locked) revert InsufficientFree();
        c.withdrawAmount = 0;
        c.collateral -= amount;
        if (!token.transfer(msg.sender, amount)) revert TransferFailed();
        emit CollateralWithdrawn(msg.sender, amount);
    }

    function setQuote(uint256 rate, uint256 maxAmount) external onlyCashier {
        if (rate == 0 || maxAmount == 0) revert InvalidAmount();
        Cashier storage c = cashiers[msg.sender];
        c.rate = rate;
        c.maxAmount = maxAmount;
        emit QuoteUpdated(msg.sender, rate, maxAmount);
    }

    function setActive(bool active) external onlyCashier {
        cashiers[msg.sender].active = active;
        emit ActiveChanged(msg.sender, active);
    }

    function cashierList() external view returns (address[] memory) {
        return cashierAddrs;
    }

    function movementsOf(address account) external view returns (uint256[] memory) {
        return movements[account];
    }

    // ---------- transfers ----------

    /// What a transfer of amountMXN would look like now: the cashiers the contract would pick and the amounts.
    function quote(uint256 amountMXN) external view returns (address mx, address us, uint256 usdtAmount, uint256 amountUSD) {
        uint256 mxRate;
        (mx, mxRate, usdtAmount) = _bestMX(amountMXN, address(0));
        if (mx == address(0)) return (mx, us, 0, 0);
        uint256 usRate;
        (us, usRate) = _bestUS(usdtAmount, address(0));
        amountUSD = usdtAmount * usRate / RATE_SCALE;
    }

    /// The sender in Mexico asks to send amountMXN to a username. The MX cashier with the lowest valid price is
    /// picked and its collateral for the digital USD is frozen; only then the app shows where to pay by SPEI.
    function reserve(string calldata key, uint256 amountMXN) external returns (uint256 id) {
        address recipient = remesa.resolveKey(key);
        if (recipient == address(0)) revert UnknownKey();
        if (amountMXN == 0) revert InvalidAmount();
        if (openReservations[msg.sender] >= MAX_OPEN_RESERVATIONS) revert TooManyReservations();

        (address mx, , uint256 usdt) = _bestMX(amountMXN, address(0));
        if (mx == address(0) || usdt == 0) revert NoCashierAvailable();
        cashiers[mx].locked += usdt;

        id = ++nextId;
        Transfer storage t = transfers[id];
        t.sender = msg.sender;
        t.recipient = recipient;
        t.cashierMX = mx;
        t.amountMXN = amountMXN;
        t.usdtAmount = usdt;
        t.deadline = uint64(block.timestamp + RESERVE_TTL);
        t.createdAt = uint64(block.timestamp);
        t.status = Status.Reserved;
        openReservations[msg.sender]++;
        movements[msg.sender].push(id);
        if (recipient != msg.sender) movements[recipient].push(id);
        movements[mx].push(id);
        emit Reserved(id, msg.sender, mx, amountMXN, usdt, t.deadline);
    }

    /// The MX cashier confirms the SPEI arrived: its frozen digital USD move into the transfer and, in the same
    /// transaction, the best US cashier is assigned to pay the Zelle.
    function createTransfer(uint256 id) external {
        Transfer storage t = transfers[id];
        if (t.status != Status.Reserved) revert BadStatus();
        if (msg.sender != t.cashierMX) revert NotAllowed();
        if (block.timestamp > t.deadline) revert TooLate();

        Cashier storage mx = cashiers[t.cashierMX];
        mx.locked -= t.usdtAmount;
        mx.collateral -= t.usdtAmount;
        openReservations[t.sender]--;
        emit Created(id, t.cashierMX, t.usdtAmount);
        _assign(id, t, address(0));
    }

    function markPaid(uint256 id, string calldata folio) external {
        Transfer storage t = transfers[id];
        if (t.status != Status.Assigned) revert BadStatus();
        if (msg.sender != t.cashierUS) revert NotAllowed();
        if (block.timestamp > t.deadline) revert TooLate();
        t.status = Status.Paid;
        t.paidAt = uint64(block.timestamp);
        t.folio = folio;
        usdBalance[t.recipient] += t.amountUSD;
        emit Paid(id, msg.sender, folio);
    }

    function confirm(uint256 id) external {
        Transfer storage t = transfers[id];
        if (t.status != Status.Paid) revert BadStatus();
        if (msg.sender != t.recipient) revert NotAllowed();
        _release(id, t, false);
    }

    function autoRelease(uint256 id) external {
        Transfer storage t = transfers[id];
        if (t.status != Status.Paid) revert BadStatus();
        if (block.timestamp < t.paidAt + AUTO_RELEASE) revert TooEarly();
        _release(id, t, true);
    }

    /// Recipient says the Zelle never arrived: everything stays frozen. Resolution is roadmap.
    function dispute(uint256 id) external {
        Transfer storage t = transfers[id];
        if (t.status != Status.Paid) revert BadStatus();
        if (msg.sender != t.recipient) revert NotAllowed();
        t.status = Status.Disputed;
        emit Disputed(id);
    }

    function reassignOnTimeout(uint256 id) external {
        Transfer storage t = transfers[id];
        if (t.status != Status.Assigned) revert BadStatus();
        if (block.timestamp <= t.deadline) revert TooEarly();
        address old = t.cashierUS;
        Cashier storage c = cashiers[old];
        c.locked -= t.usdtAmount;
        c.failCount++;
        _assign(id, t, old);
        emit Reassigned(id, old, t.cashierUS);
    }

    function expireReservation(uint256 id) external {
        Transfer storage t = transfers[id];
        if (t.status != Status.Reserved) revert BadStatus();
        if (block.timestamp <= t.deadline) revert TooEarly();
        cashiers[t.cashierMX].locked -= t.usdtAmount;
        openReservations[t.sender]--;
        t.status = Status.Expired;
        emit Expired(id);
    }

    // ---------- internals ----------

    function _assign(uint256 id, Transfer storage t, address exclude) internal {
        (address us, uint256 rate) = _bestUS(t.usdtAmount, exclude);
        if (us == address(0)) revert NoCashierAvailable();
        cashiers[us].locked += t.usdtAmount;
        t.cashierUS = us;
        movements[us].push(id);
        t.amountUSD = t.usdtAmount * rate / RATE_SCALE;
        t.deadline = uint64(block.timestamp + PAY_TTL);
        t.status = Status.Assigned;
        emit Assigned(id, us, t.amountUSD, t.deadline);
    }

    /// The US cashier paid the Zelle and the recipient got it: the digital USD become the US cashier's collateral.
    function _release(uint256 id, Transfer storage t, bool auto_) internal {
        t.status = Status.Confirmed;
        Cashier storage us = cashiers[t.cashierUS];
        us.locked -= t.usdtAmount;
        us.collateral += t.usdtAmount;
        us.successCount++;
        cashiers[t.cashierMX].successCount++;
        emit Confirmed(id, auto_);
    }

    /// MX cashier with the LOWEST valid price (MXN per digital USD), at most the reference plus the margin cap, with
    /// free collateral for the digital USD it would give. Returns its rate and those digital USD.
    function _bestMX(uint256 amountMXN, address exclude) internal view returns (address best, uint256 bestRate, uint256 usdt) {
        uint256 maxRate = remesa.referenceRate() * (10_000 + remesa.maxSpreadBps()) / 10_000;
        for (uint256 i = 0; i < cashierAddrs.length; i++) {
            address a = cashierAddrs[i];
            Cashier storage c = cashiers[a];
            if (a == exclude || !approved[a] || !c.active || c.kind != Kind.MX) continue;
            if (c.rate > maxRate || (bestRate != 0 && c.rate >= bestRate)) continue;
            uint256 lock = amountMXN * RATE_SCALE / c.rate;
            if (lock > c.maxAmount || c.collateral < c.maxAmount || c.collateral - c.locked < lock) continue;
            best = a;
            bestRate = c.rate;
            usdt = lock;
        }
    }

    /// US cashier with the HIGHEST valid rate (Zelle USD per digital USD), at least 1 minus the margin cap, with free
    /// collateral for the digital USD of the transfer.
    function _bestUS(uint256 usdtAmount, address exclude) internal view returns (address best, uint256 bestRate) {
        uint256 minRate = RATE_SCALE * (10_000 - remesa.maxSpreadBps()) / 10_000;
        for (uint256 i = 0; i < cashierAddrs.length; i++) {
            address a = cashierAddrs[i];
            Cashier storage c = cashiers[a];
            if (a == exclude || !approved[a] || !c.active || c.kind != Kind.US) continue;
            if (c.rate < minRate || c.rate <= bestRate) continue;
            if (c.maxAmount < usdtAmount || c.collateral < c.maxAmount || c.collateral - c.locked < usdtAmount) continue;
            best = a;
            bestRate = c.rate;
        }
    }
}
