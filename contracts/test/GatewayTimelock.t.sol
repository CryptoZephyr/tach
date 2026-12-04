// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CallGuarantee} from "../src/CallGuarantee.sol";
import {Mock3009} from "./mocks/Mock3009.sol";

/// The seller can swap the witness key, but only after a delay that lets every open ticket finish first.
contract GatewayTimelockTest is Test {
    uint64 constant PROMISE = 8;
    uint64 constant LIFE = 10;
    uint64 constant WINDOW = 20;
    uint96 constant PRICE = 1e6;
    Mock3009 usd;
    CallGuarantee cg;
    address seller = makeAddr("seller");
    address gateway = makeAddr("gateway");
    address thief = makeAddr("sellerOwnKey");
    address agent;
    uint256 agentKey;
    bytes32 constant T1 = keccak256("t1");
    bytes32 constant T2 = keccak256("t2");
    bytes32 constant REQ = keccak256("req");
    bytes32 constant RESP = keccak256("resp");

    function setUp() public {
        vm.roll(1000);
        (agent, agentKey) = makeAddrAndKey("agent");
        usd = new Mock3009();
        cg = new CallGuarantee(usd, seller, gateway, PROMISE, LIFE, WINDOW, PRICE, 10_000, 0, address(0xFEE));
        usd.mint(seller, 10e6);
        usd.mint(agent, 10e6);
        vm.startPrank(seller);
        usd.approve(address(cg), type(uint256).max);
        cg.addBond(5e6);
        vm.stopPrank();
    }

    function _buy(bytes32 id) internal {
        bytes32 nonce = cg.purchaseNonce(id);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(agentKey, keccak256(abi.encode(agent, address(cg), uint256(PRICE), nonce)));
        cg.buy(id, agent, 0, type(uint256).max, v, r, s);
    }

    function test_delayCoversTheWholeTicketLife() public view {
        assertEq(cg.gatewayDelay(), LIFE + PROMISE + WINDOW);
    }

    function test_onlySellerCanQueueOrCancel() public {
        vm.prank(agent);
        vm.expectRevert(CallGuarantee.NotSeller.selector);
        cg.setGateway(thief);
        vm.prank(seller);
        vm.expectRevert(CallGuarantee.NoPendingGateway.selector);
        cg.cancelGatewayChange();
    }

    function test_queueStopsNewBuysAndCancelReopensThem() public {
        vm.prank(seller);
        cg.setGateway(thief);
        assertEq(cg.pendingGateway(), thief);
        assertEq(cg.gateway(), gateway, "the old witness stays in charge");

        bytes32 nonce = cg.purchaseNonce(T1);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(agentKey, keccak256(abi.encode(agent, address(cg), uint256(PRICE), nonce)));
        vm.expectRevert(CallGuarantee.GatewayChangePending.selector);
        cg.buy(T1, agent, 0, type(uint256).max, v, r, s);

        vm.prank(seller);
        cg.cancelGatewayChange();
        assertEq(cg.pendingGateway(), address(0));
        _buy(T1);
    }

    function test_cannotApplyEarly() public {
        vm.prank(seller);
        cg.setGateway(thief);
        uint64 at = cg.gatewayChangeAt();
        vm.roll(at - 1);
        vm.expectRevert(abi.encodeWithSelector(CallGuarantee.GatewayChangeTooEarly.selector, at));
        cg.applyGateway();
        vm.roll(at);
        cg.applyGateway();
        assertEq(cg.gateway(), thief);
        assertEq(cg.pendingGateway(), address(0));
    }

    /// The attack the delay exists for: a ticket is open, the seller swaps in its own key and tries to stamp a
    /// delivery that never happened. By the time the new key can act, the promise for that ticket is long over.
    function test_rotatedWitnessCannotFakeDeliveryForAnOpenTicket() public {
        _buy(T1);
        bytes32 reqRoot = cg.requestLeaf(T1, REQ);
        vm.prank(gateway);
        cg.anchorRequests(reqRoot); // stamped at 1000, the old witness did its job

        vm.prank(seller);
        cg.setGateway(thief);
        vm.roll(block.number + cg.gatewayDelay());
        cg.applyGateway();

        bytes32 delRoot = cg.deliveryLeaf(T1, REQ, RESP);
        vm.prank(thief);
        cg.anchorDeliveries(delRoot);

        vm.expectPartialRevert(CallGuarantee.DeliveredTooLate.selector);
        cg.collect(T1, CallGuarantee.DeliveryProof(REQ, RESP, reqRoot, new bytes32[](0), delRoot, new bytes32[](0)));

        // and the buyer is made whole
        vm.roll(block.number + 1);
        uint256 before = usd.balanceOf(agent);
        cg.refund(T1);
        assertEq(usd.balanceOf(agent), before + 2 * PRICE);
    }

    function test_oldWitnessStillSettlesOpenTicketsWhileQueued() public {
        _buy(T1);
        bytes32 reqRoot = cg.requestLeaf(T1, REQ);
        vm.prank(gateway);
        cg.anchorRequests(reqRoot);
        vm.prank(seller);
        cg.setGateway(thief);
        vm.roll(block.number + 3);
        bytes32 delRoot = cg.deliveryLeaf(T1, REQ, RESP);
        vm.prank(gateway);
        cg.anchorDeliveries(delRoot);
        cg.collect(T1, CallGuarantee.DeliveryProof(REQ, RESP, reqRoot, new bytes32[](0), delRoot, new bytes32[](0)));
    }
}
