// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {CallGuarantee} from "./CallGuarantee.sol";

/// @title SessionVault: the owner funds a vault, and each agent key may draw a listing's price, within caps.
/// @notice A draw sends the listing's exact price to the agent key, which then signs the EIP-3009 authorization
///         for CallGuarantee.buy. Per-call cap, daily cap, listing allowlist and expiry bound what a leaked agent
///         key can draw. Revoke takes effect on the next draw. The vault cannot control where the agent spends
///         the drawn tokens; only the CallGuarantee terms apply to the purchase itself.
contract SessionVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Session {
        bool active;
        uint96 perCallCap;
        uint96 dailyCap;
        uint64 expiresAt;
        uint96 spentToday;
        uint64 day; // block.timestamp / 1 days when spentToday was last reset
    }

    IERC20 public immutable token;
    address public immutable owner;
    mapping(address => Session) public sessions;
    mapping(address => mapping(address => bool)) public allowed; // agent => listing => allowed

    event Deposited(uint256 amount);
    event Withdrawn(uint256 amount);
    event SessionSet(address indexed agent, uint96 perCallCap, uint96 dailyCap, uint64 expiresAt);
    event ListingAllowed(address indexed agent, address indexed listing, bool allowed);
    event Revoked(address indexed agent);
    event Drawn(address indexed agent, address indexed listing, uint256 amount);

    error NotOwner();
    error NoSession();
    error Inactive();
    error Expired();
    error NotAllowlisted();
    error OverPerCall(uint256 price, uint96 cap);
    error OverDaily(uint256 price, uint96 remaining);
    error InsufficientVault(uint256 balance, uint256 needed);
    error BadCaps();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(IERC20 token_) {
        token = token_;
        owner = msg.sender;
    }

    function deposit(uint256 amount) external onlyOwner {
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Deposited(amount);
    }

    function withdraw(uint256 amount) external nonReentrant onlyOwner {
        token.safeTransfer(owner, amount);
        emit Withdrawn(amount);
    }

    function setSession(address agent, uint96 perCallCap, uint96 dailyCap, uint64 expiresAt) external onlyOwner {
        if (perCallCap == 0 || perCallCap > dailyCap) revert BadCaps();
        Session storage s = sessions[agent];
        s.active = true;
        s.perCallCap = perCallCap;
        s.dailyCap = dailyCap;
        s.expiresAt = expiresAt;
        emit SessionSet(agent, perCallCap, dailyCap, expiresAt);
    }

    function setAllowed(address agent, address listing, bool value) external onlyOwner {
        allowed[agent][listing] = value;
        emit ListingAllowed(agent, listing, value);
    }

    /// @notice Instant revoke. No further draws for this agent key until a new session is set.
    function revoke(address agent) external onlyOwner {
        sessions[agent].active = false;
        emit Revoked(agent);
    }

    /// @notice Called by the agent key. Sends the listing's price to the agent, within every cap.
    function draw(address listing) external nonReentrant returns (uint256 amount) {
        Session storage s = sessions[msg.sender];
        if (s.perCallCap == 0) revert NoSession();
        if (!s.active) revert Inactive();
        if (block.timestamp > s.expiresAt) revert Expired();
        if (!allowed[msg.sender][listing]) revert NotAllowlisted();

        amount = CallGuarantee(listing).price();
        if (amount > s.perCallCap) revert OverPerCall(amount, s.perCallCap);

        uint64 today = uint64(block.timestamp / 1 days);
        if (s.day != today) {
            s.day = today;
            s.spentToday = 0;
        }
        // The owner can lower dailyCap below what was already spent today. That leaves nothing for the day, not an underflow.
        uint256 remaining = s.dailyCap > s.spentToday ? s.dailyCap - s.spentToday : 0;
        if (amount > remaining) revert OverDaily(amount, uint96(remaining));
        s.spentToday += uint96(amount);

        uint256 bal = token.balanceOf(address(this));
        if (bal < amount) revert InsufficientVault(bal, amount);
        token.safeTransfer(msg.sender, amount);
        emit Drawn(msg.sender, listing, amount);
    }

    function remainingToday(address agent) external view returns (uint256) {
        Session storage s = sessions[agent];
        if (s.day != uint64(block.timestamp / 1 days)) return s.dailyCap;
        return s.dailyCap > s.spentToday ? s.dailyCap - s.spentToday : 0;
    }
}
