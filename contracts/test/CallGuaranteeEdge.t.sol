// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CallGuarantee} from "../src/CallGuarantee.sol";
import {Mock3009} from "./mocks/Mock3009.sol";

/// Edge cases around timing, double settlement, bond changes, wrong tickets and rounding.
contract CallGuaranteeEdgeTest is Test {
    uint64 constant PROMISE = 8;
    uint64 constant LIFE = 10;
    uint64 constant WINDOW = 20;
    uint96 constant PRICE = 1e6;
    Mock3009 usd;
    CallGuarantee cg;
    address seller = makeAddr("atlas");
    address gateway = makeAddr("gateway");
    address agent;
    uint256 agentKey;
    bytes32 constant T1 = keccak256("t1");
    bytes32 constant T2 = keccak256("t2");
    bytes32 constant REQ = keccak256("tx 0xabc status?");
    bytes32 constant RESP = keccak256('{"status":"success","block":4001538}');

    // Buy at block 1000: expiresAt = 1010, settlesAt = 1010 + 8 + 20 = 1038.
    uint64 constant START = 1000;
    uint64 constant SETTLES = 1038;

    function setUp() public {
        vm.roll(START);
        (agent, agentKey) = makeAddrAndKey("agent");
        usd = new Mock3009();
        cg = new CallGuarantee(usd, seller, gateway, PROMISE, LIFE, WINDOW, PRICE, 10_000, 0, address(0xFEE));
        usd.mint(seller, 10e6);
        usd.mint(agent, 10e6);
        vm.startPrank(seller);
        usd.approve(address(cg), type(uint256).max);
        cg.addBond(2e6);
        vm.stopPrank();
    }

    function _buyWith(CallGuarantee c, uint96 p, bytes32 id) internal {
        bytes32 nonce = c.purchaseNonce(id);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentKey, keccak256(abi.encode(agent, address(c), uint256(p), nonce)));
        c.buy(id, agent, 0, type(uint256).max, v, r, s);
    }

    function _buy(bytes32 id) internal {
        _buyWith(cg, PRICE, id);
    }

    function _stampRequestFor(bytes32 id) internal returns (bytes32 root) {
        root = cg.requestLeaf(id, REQ);
        vm.prank(gateway);
        cg.anchorRequests(root);
    }

    function _stampDeliveryFor(bytes32 id) internal returns (bytes32 root) {
        root = cg.deliveryLeaf(id, REQ, RESP);
        vm.prank(gateway);
        cg.anchorDeliveries(root);
    }

    function _proof(bytes32 reqRoot, bytes32 delRoot) internal pure returns (CallGuarantee.DeliveryProof memory) {
        return CallGuarantee.DeliveryProof(REQ, RESP, reqRoot, new bytes32[](0), delRoot, new bytes32[](0));
    }

    /// Request stamped at START, delivery stamped at START + 8 (the last on-time block).
    function _happyPath(bytes32 id) internal returns (CallGuarantee.DeliveryProof memory) {
        _buy(id);
        bytes32 reqRoot = _stampRequestFor(id);
        vm.roll(START + PROMISE);
        bytes32 delRoot = _stampDeliveryFor(id);
        return _proof(reqRoot, delRoot);
    }

    // ------------------------------------------------------------------ timing

    function test_refundAtSettlesAt_reverts_thenSucceedsOneBlockLater() public {
        _buy(T1);
        vm.roll(SETTLES);
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.StillCollectable.selector, SETTLES));
        cg.refund(T1);

        vm.roll(SETTLES + 1);
        cg.refund(T1);
        (, , , , uint8 state) = cg.tickets(T1);
        assertEq(state, 3);
    }

    function test_collectAtLastWindowBlock_succeeds() public {
        CallGuarantee.DeliveryProof memory p = _happyPath(T1);
        vm.roll(SETTLES);
        cg.collect(T1, p);
        (, , , , uint8 state) = cg.tickets(T1);
        assertEq(state, 2);
        assertEq(usd.balanceOf(seller), 10e6 - 2e6 + PRICE);
    }

    function test_collectOneBlockAfterWindow_reverts() public {
        CallGuarantee.DeliveryProof memory p = _happyPath(T1);
        vm.roll(SETTLES + 1);
        vm.expectRevert(CallGuarantee.CollectWindowClosed.selector);
        cg.collect(T1, p);
    }

    function test_deliveryOnePastPromise_isLate() public {
        _buy(T1);
        bytes32 reqRoot = _stampRequestFor(T1);
        vm.roll(START + PROMISE + 1);
        bytes32 delRoot = _stampDeliveryFor(T1);
        CallGuarantee.DeliveryProof memory p = _proof(reqRoot, delRoot);
        // bD = bR + PROMISE + 1 is late.
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.DeliveredTooLate.selector, START, START + PROMISE + 1));
        cg.collect(T1, p);
    }

    // ------------------------------------------------------------------ double settlement

    function test_doubleCollect_reverts() public {
        CallGuarantee.DeliveryProof memory p = _happyPath(T1);
        cg.collect(T1, p);
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.BadState.selector, uint8(2)));
        cg.collect(T1, p);
    }

    function test_collectAfterRefund_reverts() public {
        CallGuarantee.DeliveryProof memory p = _happyPath(T1);
        vm.roll(SETTLES + 1);
        cg.refund(T1);
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.BadState.selector, uint8(3)));
        cg.collect(T1, p);
    }

    function test_refundAfterCollect_reverts() public {
        CallGuarantee.DeliveryProof memory p = _happyPath(T1);
        cg.collect(T1, p);
        vm.roll(SETTLES + 1);
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.BadState.selector, uint8(2)));
        cg.refund(T1);
    }

    // ------------------------------------------------------------------ bond

    function test_bondTopUpWhileOpen_isUsedByRefund() public {
        _buy(T1); // committed 1e6, bond 2e6
        vm.prank(seller);
        cg.addBond(1e6); // bond 3e6
        assertEq(cg.freeBond(), 2e6);

        vm.roll(SETTLES + 1);
        cg.refund(T1);
        assertEq(cg.bond(), 2e6); // 3e6 minus the 1e6 compensation paid out
        assertEq(cg.committed(), 0);
        assertEq(cg.freeBond(), 2e6);
    }

    // ------------------------------------------------------------------ wrong ticket

    function test_validProofForOtherTicket_reverts() public {
        // Stamp T1's request and delivery. Then try to collect T2 with T1's valid proof.
        _buy(T1);
        _buy(T2);
        bytes32 reqRoot = _stampRequestFor(T1);
        vm.roll(START + PROMISE);
        bytes32 delRoot = _stampDeliveryFor(T1);
        CallGuarantee.DeliveryProof memory p = _proof(reqRoot, delRoot);
        vm.expectRevert(CallGuarantee.NotInRoot.selector);
        cg.collect(T2, p);
    }

    // ------------------------------------------------------------------ rounding

    function test_compensationRoundsDown_atSmallPrice() public {
        // 3 units * 3333 bps = 0.9999, which floors to 0 compensation.
        CallGuarantee small = new CallGuarantee(usd, seller, gateway, PROMISE, LIFE, WINDOW, 3, 3333, 0, address(0xFEE));
        vm.prank(seller);
        usd.approve(address(small), type(uint256).max);
        bytes32 id = keccak256("small");

        uint256 agentBefore = usd.balanceOf(agent);
        _buyWith(small, 3, id);
        assertEq(small.committed(), 0);

        vm.roll(SETTLES + 1);
        small.refund(id);
        assertEq(usd.balanceOf(agent), agentBefore); // price 3 paid in, 3 back out, no compensation
        assertEq(small.bond(), 0);
    }
}
