// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

interface IERC3009Receive {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title CallGuarantee: pay on verified delivery, or get the price back plus compensation.
/// @notice An agent buys one guaranteed call from a seller by signing an EIP-3009 authorization (no gas). The price is
///         held here, not paid to the seller. The gateway in the request path stamps request batches and, only after
///         its checks pass (the response has every field the listing promised, and for checkable data it matches the
///         chain), delivery batches. Both are timed by the block that included them.
///         - Seller gets paid only by proving: request stamped at bR (no later than the ticket's expiry) and a passing
///           delivery stamped at bD <= bR + promiseBlocks. Anyone (the seller's bot) can trigger it.
///         - Otherwise, after the collection window, anyone triggers the refund: the price back from escrow plus
///           compensation from the seller's bond. That covers late, missing, malformed or wrong answers, and calls
///           whose request was never stamped (gateway down): the default outcome is the buyer's money back.
///         There are no claims, disputes or arbiters: the seller carries the burden of proof.
/// @dev The gateway is a witness (it can't move money). What "passing" means is the gateway's check.
///      The seller can rotate the gateway and pause new buys, stamps and collects if a key is lost or
///      compromised. Refunds always stay open so a pause can never trap an agent's money.
contract CallGuarantee is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Ticket {
        address agent;
        uint96 price; // held in escrow
        uint96 compensation; // reserved from the bond
        uint64 expiresAt; // last block the request may be stamped
        uint8 state; // 1 open, 2 paid to seller, 3 refunded
    }

    IERC20 public immutable token;
    address public immutable seller;
    address public gateway;
    address public pendingGateway; // a queued witness change, zero when none
    uint64 public gatewayChangeAt; // first block at which the queued change can be applied
    bool public paused;
    uint64 public immutable promiseBlocks;
    uint64 public immutable ticketLifetime;
    uint64 public immutable collectWindow;
    uint96 public immutable price;
    uint16 public immutable compensationBps; // 10000 = compensation equal to the price
    uint16 public immutable feeBps; // taken from the price on collect only, frozen per listing
    address public immutable feeRecipient;
    uint16 public constant MAX_FEE_BPS = 1000; // 10%

    uint256 public bond;
    uint256 public committed; // compensation reserved for open tickets
    uint256 public delivered;
    uint256 public refunded;
    uint256 public feesPaid;
    mapping(bytes32 => Ticket) public tickets;
    mapping(bytes32 => uint64) public requestRootAt;
    mapping(bytes32 => uint64) public deliveryRootAt;

    event Bought(bytes32 indexed ticketId, address indexed agent, uint256 price, uint64 expiresAt);
    event Anchored(bool indexed delivery, bytes32 indexed root, uint64 blockNumber);
    event Collected(bytes32 indexed ticketId, uint64 requestBlock, uint64 deliveryBlock);
    event Refunded(bytes32 indexed ticketId, address indexed agent, uint256 price, uint256 compensation);
    event GatewayChanged(address indexed oldGateway, address indexed newGateway);
    event GatewayQueued(address indexed newGateway, uint64 effectiveAt);
    event GatewayChangeCancelled(address indexed newGateway);
    event PausedSet(bool paused);
    event Fee(bytes32 indexed ticketId, address indexed recipient, uint256 amount);

    error NotSeller();
    error NotGateway();
    error BadGateway();
    error Paused();
    error TicketExists();
    error BadState(uint8 state);
    error BondCannotCover(uint256 free, uint256 needed);
    error AlreadyAnchored();
    error RootNotAnchored();
    error NotInRoot();
    error RequestAfterExpiry();
    error DeliveredTooLate(uint64 requestBlock, uint64 deliveryBlock);
    error DeliveryBeforeRequest(uint64 requestBlock, uint64 deliveryBlock);
    error CollectWindowClosed();
    error StillCollectable(uint64 until);
    error BadFee();
    error GatewayChangePending();
    error NoPendingGateway();
    error GatewayChangeTooEarly(uint64 effectiveAt);

    modifier onlySeller() {
        if (msg.sender != seller) revert NotSeller();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    constructor(
        IERC20 token_,
        address seller_,
        address gateway_,
        uint64 promiseBlocks_,
        uint64 ticketLifetime_,
        uint64 collectWindow_,
        uint96 price_,
        uint16 compensationBps_,
        uint16 feeBps_,
        address feeRecipient_
    ) {
        if (feeBps_ > MAX_FEE_BPS) revert BadFee();
        token = token_;
        seller = seller_;
        gateway = gateway_;
        promiseBlocks = promiseBlocks_;
        ticketLifetime = ticketLifetime_;
        collectWindow = collectWindow_;
        price = price_;
        compensationBps = compensationBps_;
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
    }

    /// @notice Blocks between queueing a witness change and applying it. It is long enough for every ticket bought
    /// before the change to reach a final state, so no ticket ever sees two witnesses.
    function gatewayDelay() public view returns (uint64) {
        return ticketLifetime + promiseBlocks + collectWindow;
    }

    /// @notice Queue a new witness key. Only the seller can do it. New buys stop until the change is applied or
    /// cancelled, and the current gateway keeps stamping the tickets that are already open.
    function setGateway(address newGateway) external onlySeller {
        if (newGateway == address(0)) revert BadGateway();
        pendingGateway = newGateway;
        uint64 at = uint64(block.number) + gatewayDelay();
        gatewayChangeAt = at;
        emit GatewayQueued(newGateway, at);
    }

    /// @notice Drop a queued witness change and reopen sales.
    function cancelGatewayChange() external onlySeller {
        if (pendingGateway == address(0)) revert NoPendingGateway();
        emit GatewayChangeCancelled(pendingGateway);
        pendingGateway = address(0);
        gatewayChangeAt = 0;
    }

    /// @notice Switch to the queued witness once the delay has passed. Anyone can call it.
    function applyGateway() external {
        if (pendingGateway == address(0)) revert NoPendingGateway();
        if (block.number < gatewayChangeAt) revert GatewayChangeTooEarly(gatewayChangeAt);
        address oldGateway = gateway;
        gateway = pendingGateway;
        pendingGateway = address(0);
        gatewayChangeAt = 0;
        emit GatewayChanged(oldGateway, gateway);
    }

    /// @notice Pause new buys, stamps and collects. Refunds and bond withdrawals stay open.
    function setPaused(bool value) external onlySeller {
        paused = value;
        emit PausedSet(value);
    }

    // ------------------------------------------------------------------ bond

    function addBond(uint256 amount) external {
        token.safeTransferFrom(msg.sender, address(this), amount);
        bond += amount;
    }

    function freeBond() public view returns (uint256) {
        return bond - committed;
    }

    function withdrawBond(uint256 amount) external nonReentrant onlySeller {
        if (freeBond() < amount) revert BondCannotCover(freeBond(), amount);
        bond -= amount;
        token.safeTransfer(seller, amount);
    }

    // ------------------------------------------------------------------ buying (gasless for the agent)

    function purchaseNonce(bytes32 ticketId) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), ticketId));
    }

    function buy(
        bytes32 ticketId,
        address agent,
        uint256 validAfter,
        uint256 validBefore,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant whenNotPaused {
        if (pendingGateway != address(0)) revert GatewayChangePending();
        if (tickets[ticketId].agent != address(0)) revert TicketExists();
        uint96 comp = uint96((uint256(price) * compensationBps) / 10_000);
        if (freeBond() < comp) revert BondCannotCover(freeBond(), comp);
        IERC3009Receive(address(token))
            .receiveWithAuthorization(
                agent, address(this), price, validAfter, validBefore, purchaseNonce(ticketId), v, r, s
            );
        committed += comp;
        uint64 exp = uint64(block.number) + ticketLifetime;
        tickets[ticketId] = Ticket(agent, price, comp, exp, 1);
        emit Bought(ticketId, agent, price, exp);
    }

    // ------------------------------------------------------------------ stamps (only the gateway)

    function anchorRequests(bytes32 root) external whenNotPaused {
        _anchor(root, requestRootAt, false);
    }

    /// @notice Only deliveries that passed the gateway's checks are stamped here.
    function anchorDeliveries(bytes32 root) external whenNotPaused {
        _anchor(root, deliveryRootAt, true);
    }

    function _anchor(bytes32 root, mapping(bytes32 => uint64) storage at, bool isDelivery) internal {
        if (msg.sender != gateway) revert NotGateway();
        if (at[root] != 0) revert AlreadyAnchored();
        at[root] = uint64(block.number);
        emit Anchored(isDelivery, root, uint64(block.number));
    }

    function requestLeaf(bytes32 ticketId, bytes32 requestHash) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(ticketId, requestHash))));
    }

    function deliveryLeaf(bytes32 ticketId, bytes32 requestHash, bytes32 responseHash)
        public
        pure
        returns (bytes32)
    {
        return keccak256(bytes.concat(keccak256(abi.encode(ticketId, requestHash, responseHash))));
    }

    // ------------------------------------------------------------------ settlement

    struct DeliveryProof {
        bytes32 requestHash;
        bytes32 responseHash;
        bytes32 requestRoot;
        bytes32[] requestProof;
        bytes32 deliveryRoot;
        bytes32[] deliveryProof;
    }

    /// @notice The seller is paid only with proof of an in-time, check-passing delivery.
    function collect(bytes32 ticketId, DeliveryProof calldata p) external nonReentrant whenNotPaused {
        Ticket storage t = tickets[ticketId];
        if (t.state != 1) revert BadState(t.state);
        if (block.number > t.expiresAt + promiseBlocks + collectWindow) revert CollectWindowClosed();
        (uint64 bR, uint64 bD) = _verify(ticketId, t.expiresAt, p);
        t.state = 2;
        committed -= t.compensation;
        delivered += 1;
        uint256 fee = (uint256(t.price) * feeBps) / 10_000;
        feesPaid += fee;
        token.safeTransfer(seller, uint256(t.price) - fee);
        if (fee > 0) {
            token.safeTransfer(feeRecipient, fee);
            emit Fee(ticketId, feeRecipient, fee);
        }
        emit Collected(ticketId, bR, bD);
    }

    function _verify(bytes32 ticketId, uint64 expiresAt, DeliveryProof calldata p)
        internal
        view
        returns (uint64 bR, uint64 bD)
    {
        bR = requestRootAt[p.requestRoot];
        bD = deliveryRootAt[p.deliveryRoot];
        if (bR == 0 || bD == 0) revert RootNotAnchored();
        if (bD < bR) revert DeliveryBeforeRequest(bR, bD);
        if (bR > expiresAt) revert RequestAfterExpiry();
        if (!MerkleProof.verifyCalldata(p.requestProof, p.requestRoot, requestLeaf(ticketId, p.requestHash))) revert NotInRoot();
        if (!MerkleProof.verifyCalldata(
                p.deliveryProof, p.deliveryRoot, deliveryLeaf(ticketId, p.requestHash, p.responseHash)
            )) {
            revert NotInRoot();
        }
        if (bD > bR + promiseBlocks) revert DeliveredTooLate(bR, bD);
    }

    /// @notice Default outcome: nobody proved a delivery in time, so the agent gets the price back plus compensation.
    function refund(bytes32 ticketId) external nonReentrant {
        Ticket storage t = tickets[ticketId];
        if (t.state != 1) revert BadState(t.state);
        uint64 until = t.expiresAt + promiseBlocks + collectWindow;
        if (block.number <= until) revert StillCollectable(until);
        t.state = 3;
        committed -= t.compensation;
        bond -= t.compensation;
        refunded += 1;
        token.safeTransfer(t.agent, uint256(t.price) + t.compensation);
        emit Refunded(ticketId, t.agent, t.price, t.compensation);
    }

    function settlesAt(bytes32 ticketId) external view returns (uint64) {
        return tickets[ticketId].expiresAt + promiseBlocks + collectWindow;
    }

    /// @notice Share of settled tickets that were collected on time, in basis points. Open tickets are not counted.
    function onTimeRateBps() external view returns (uint256) {
        uint256 settled = delivered + refunded;
        if (settled == 0) return 0;
        return (delivered * 10_000) / settled;
    }
}
