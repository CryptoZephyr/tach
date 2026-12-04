// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CallGuarantee} from "../src/CallGuarantee.sol";
import {Mock3009} from "./mocks/Mock3009.sol";

/// Pay on verified delivery. The seller must prove an in-time, check-passing delivery to be paid;
/// otherwise the agent gets the price back plus compensation from the seller's bond.
contract CallGuaranteeTest is Test {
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

    function setUp() public {
        vm.roll(1000);
        (agent, agentKey) = makeAddrAndKey("agent");
        usd = new Mock3009();
        cg = new CallGuarantee(usd, seller, gateway, PROMISE, LIFE, WINDOW, PRICE, 10_000, 0, address(0xFEE)); // compensation = price
        usd.mint(seller, 10e6);
        usd.mint(agent, 10e6);
        vm.startPrank(seller);
        usd.approve(address(cg), type(uint256).max);
        cg.addBond(2e6); // room for two calls' compensation
        vm.stopPrank();
    }

    function _buy(bytes32 id) internal {
        bytes32 nonce = cg.purchaseNonce(id);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(agentKey, keccak256(abi.encode(agent, address(cg), uint256(PRICE), nonce)));
        cg.buy(id, agent, 0, type(uint256).max, v, r, s);
    }

    function _p(bytes32 rr, bytes32 dr) internal pure returns (CallGuarantee.DeliveryProof memory) {
        return CallGuarantee.DeliveryProof(REQ, RESP, rr, new bytes32[](0), dr, new bytes32[](0));
    }

    function _stampRequest(bytes32 id) internal returns (bytes32 root) {
        root = cg.requestLeaf(id, REQ);
        vm.prank(gateway);
        cg.anchorRequests(root);
    }

    function _stampDelivery(bytes32 id) internal returns (bytes32 root) {
        root = cg.deliveryLeaf(id, REQ, RESP);
        vm.prank(gateway);
        cg.anchorDeliveries(root);
    }

    function test_priceIsHeldNotPaid_untilDeliveryIsProven() public {
        _buy(T1);
        assertEq(usd.balanceOf(address(cg)), 2e6 + PRICE);
        assertEq(usd.balanceOf(seller), 8e6); // nothing yet
        bytes32 rr = _stampRequest(T1);
        vm.roll(block.number + 3);
        bytes32 dr = _stampDelivery(T1);
        cg.collect(T1, _p(rr, dr)); // the seller's bot, or anyone
        assertEq(usd.balanceOf(seller), 8e6 + PRICE);
        assertEq(cg.committed(), 0);
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.BadState.selector, uint8(2)));
        cg.refund(T1);
    }

    function test_lateDelivery_cannotBeCollected_refundPlusCompensation() public {
        _buy(T1);
        bytes32 rr = _stampRequest(T1);
        vm.roll(block.number + PROMISE + 2);
        bytes32 dr = _stampDelivery(T1);
        vm.expectRevert(
            abi.encodeWithSelector(
                CallGuarantee.DeliveredTooLate.selector, uint64(1000), uint64(1000 + PROMISE + 2)
            )
        );
        cg.collect(T1, _p(rr, dr));
        vm.expectRevert(
            abi.encodeWithSelector(
                CallGuarantee.StillCollectable.selector, uint64(1000 + LIFE + PROMISE + WINDOW)
            )
        );
        cg.refund(T1);
        vm.roll(1000 + LIFE + PROMISE + WINDOW + 1);
        cg.refund(T1);
        assertEq(usd.balanceOf(agent), 10e6 + PRICE); // price back plus equal compensation
        assertEq(cg.bond(), 1e6);
    }

    function test_failedCheck_isNeverStamped_soRefund() public {
        // Missing fields or a wrong answer: the gateway stamps no delivery, so there is nothing to collect with.
        _buy(T1);
        bytes32 rr = _stampRequest(T1);
        vm.roll(block.number + 4);
        vm.expectRevert(CallGuarantee.RootNotAnchored.selector);
        cg.collect(T1, _p(rr, keccak256("no delivery")));
        vm.roll(1000 + LIFE + PROMISE + WINDOW + 1);
        cg.refund(T1);
        assertEq(usd.balanceOf(agent), 10e6 + PRICE);
    }

    function test_gatewayDown_requestNeverStamped_agentStillRefunded() public {
        _buy(T2);
        vm.roll(1000 + LIFE + PROMISE + WINDOW + 1);
        cg.refund(T2);
        assertEq(usd.balanceOf(agent), 10e6 + PRICE);
    }

    function test_requestStampedAfterExpiry_doesNotCount() public {
        _buy(T1);
        vm.roll(1000 + LIFE + 1);
        bytes32 rr = _stampRequest(T1);
        bytes32 dr = _stampDelivery(T1);
        vm.expectRevert(CallGuarantee.RequestAfterExpiry.selector);
        cg.collect(T1, _p(rr, dr));
    }

    function test_bondCapsSales_andLocksWhileOpen() public {
        _buy(T1);
        _buy(T2);
        bytes32 nonce = cg.purchaseNonce(keccak256("t3"));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(agentKey, keccak256(abi.encode(agent, address(cg), uint256(PRICE), nonce)));
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.BondCannotCover.selector, 0, uint256(PRICE)));
        cg.buy(keccak256("t3"), agent, 0, type(uint256).max, v, r, s);
        vm.prank(seller);
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.BondCannotCover.selector, 0, 1));
        cg.withdrawBond(1);
    }

    function test_onlyGatewayStamps_andNoRestamping() public {
        vm.prank(seller);
        vm.expectRevert(CallGuarantee.NotGateway.selector);
        cg.anchorDeliveries(keccak256("x"));
        vm.prank(gateway);
        cg.anchorDeliveries(keccak256("y"));
        vm.prank(gateway);
        vm.expectRevert(CallGuarantee.AlreadyAnchored.selector);
        cg.anchorDeliveries(keccak256("y"));
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(bytes.concat(a, b)) : keccak256(bytes.concat(b, a));
    }

    function test_deliveryBeforeRequest_cannotBeCollected() public {
        _buy(T1);
        bytes32 dr = _stampDelivery(T1);
        vm.roll(block.number + 4);
        bytes32 rr = _stampRequest(T1);
        vm.expectRevert(
            abi.encodeWithSelector(CallGuarantee.DeliveryBeforeRequest.selector, uint64(1004), uint64(1000))
        );
        cg.collect(T1, _p(rr, dr));
    }

    function test_gatewayRotation_andPause_keepRefundOpen() public {
        address newGateway = makeAddr("gateway2");
        vm.prank(agent);
        vm.expectRevert(CallGuarantee.NotSeller.selector);
        cg.setGateway(newGateway);
        vm.prank(agent);
        vm.expectRevert(CallGuarantee.NotSeller.selector);
        cg.setPaused(true);

        _buy(T1);
        vm.prank(seller);
        cg.setGateway(newGateway);
        // the old witness keeps working until the change is applied
        vm.roll(block.number + cg.gatewayDelay());
        cg.applyGateway();
        bytes32 rr = cg.requestLeaf(T1, REQ);
        vm.prank(gateway);
        vm.expectRevert(CallGuarantee.NotGateway.selector);
        cg.anchorRequests(rr);

        bytes32 dr = cg.deliveryLeaf(T1, REQ, RESP);
        vm.prank(newGateway);
        cg.anchorRequests(rr);
        vm.prank(newGateway);
        cg.anchorDeliveries(dr);

        vm.prank(seller);
        cg.setPaused(true);
        vm.expectRevert(CallGuarantee.Paused.selector);
        cg.collect(T1, _p(rr, dr));
        bytes32 nonce = cg.purchaseNonce(T2);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(agentKey, keccak256(abi.encode(agent, address(cg), uint256(PRICE), nonce)));
        vm.expectRevert(CallGuarantee.Paused.selector);
        cg.buy(T2, agent, 0, type(uint256).max, v, r, s);

        vm.roll(1000 + LIFE + PROMISE + WINDOW + 1);
        cg.refund(T1);
        assertEq(usd.balanceOf(agent), 10e6 + PRICE);
    }

    function test_batchedMerkleProofs_collect() public {
        bytes32 r1 = cg.requestLeaf(T1, REQ);
        bytes32 r2 = cg.requestLeaf(T2, REQ);
        bytes32 requestRoot = _pair(r1, r2);
        bytes32[] memory requestProof = new bytes32[](1);
        requestProof[0] = r2;

        bytes32 d1 = cg.deliveryLeaf(T1, REQ, RESP);
        bytes32 d2 = cg.deliveryLeaf(T2, REQ, RESP);
        bytes32 deliveryRoot = _pair(d1, d2);
        bytes32[] memory deliveryProof = new bytes32[](1);
        deliveryProof[0] = d2;

        _buy(T1);
        _buy(T2);
        vm.prank(gateway);
        cg.anchorRequests(requestRoot);
        vm.roll(block.number + 3);
        vm.prank(gateway);
        cg.anchorDeliveries(deliveryRoot);

        CallGuarantee.DeliveryProof memory bad =
            CallGuarantee.DeliveryProof(REQ, RESP, requestRoot, requestProof, deliveryRoot, new bytes32[](0));
        vm.expectRevert(CallGuarantee.NotInRoot.selector);
        cg.collect(T2, bad);

        CallGuarantee.DeliveryProof memory good =
            CallGuarantee.DeliveryProof(REQ, RESP, requestRoot, requestProof, deliveryRoot, deliveryProof);
        cg.collect(T1, good);
        assertEq(usd.balanceOf(seller), 8e6 + PRICE);
        assertEq(cg.committed(), PRICE);
    }
}
