// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CallGuarantee} from "../src/CallGuarantee.sol";
import {Mock3009} from "./mocks/Mock3009.sol";

/// Seller fee on collect, frozen and capped; refunds untouched; stats; accounting under many tickets.
contract CallGuaranteeFeeTest is Test {
    uint64 constant PROMISE = 8;
    uint64 constant LIFE = 10;
    uint64 constant WINDOW = 20;
    uint96 constant PRICE = 1e6;
    uint16 constant FEE = 300; // 3%
    uint64 constant START = 1000;
    uint64 constant SETTLES = 1038;
    Mock3009 usd;
    CallGuarantee cg;
    address seller = makeAddr("atlas");
    address gateway = makeAddr("gateway");
    address treasury = makeAddr("treasury");
    address agent;
    uint256 agentKey;
    bytes32 constant REQ = keccak256("tx 0xabc status?");
    bytes32 constant RESP = keccak256('{"status":"success","block":4001538}');

    function setUp() public {
        vm.roll(START);
        (agent, agentKey) = makeAddrAndKey("agent");
        usd = new Mock3009();
        cg = new CallGuarantee(usd, seller, gateway, PROMISE, LIFE, WINDOW, PRICE, 10_000, FEE, treasury);
        usd.mint(seller, 100e6);
        usd.mint(agent, 100e6);
        vm.startPrank(seller);
        usd.approve(address(cg), type(uint256).max);
        cg.addBond(2e6);
        vm.stopPrank();
    }

    function _buy(bytes32 id) internal {
        bytes32 nonce = cg.purchaseNonce(id);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(agentKey, keccak256(abi.encode(agent, address(cg), uint256(PRICE), nonce)));
        cg.buy(id, agent, 0, type(uint256).max, v, r, s);
    }

    function _stampReq(bytes32 id) internal returns (bytes32 root) {
        root = cg.requestLeaf(id, REQ);
        vm.prank(gateway);
        cg.anchorRequests(root);
    }

    function _stampDel(bytes32 id) internal returns (bytes32 root) {
        root = cg.deliveryLeaf(id, REQ, RESP);
        vm.prank(gateway);
        cg.anchorDeliveries(root);
    }

    function _deliver(bytes32 id) internal returns (CallGuarantee.DeliveryProof memory p) {
        bytes32 rr = _stampReq(id);
        vm.roll(START + PROMISE);
        bytes32 dr = _stampDel(id);
        p = CallGuarantee.DeliveryProof(REQ, RESP, rr, new bytes32[](0), dr, new bytes32[](0));
        vm.roll(START);
    }

    // ------------------------------------------------------------------ fee

    function test_fee_takenOnCollect_restToSeller() public {
        bytes32 id = keccak256("f1");
        _buy(id);
        CallGuarantee.DeliveryProof memory p = _deliver(id);
        vm.roll(SETTLES);
        uint256 sellerBefore = usd.balanceOf(seller);

        vm.expectEmit(true, true, false, true, address(cg));
        emit CallGuarantee.Fee(id, treasury, 30_000);
        cg.collect(id, p);

        assertEq(usd.balanceOf(treasury), 30_000);
        assertEq(usd.balanceOf(seller) - sellerBefore, 970_000);
        assertEq(cg.feesPaid(), 30_000);
    }

    function test_fee_zero_sendsNothingToRecipient() public {
        CallGuarantee free = new CallGuarantee(usd, seller, gateway, PROMISE, LIFE, WINDOW, PRICE, 10_000, 0, treasury);
        vm.prank(seller);
        usd.approve(address(free), type(uint256).max);
        vm.prank(seller);
        free.addBond(1e6);
        bytes32 id = keccak256("f0");
        bytes32 nonce = free.purchaseNonce(id);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(agentKey, keccak256(abi.encode(agent, address(free), uint256(PRICE), nonce)));
        free.buy(id, agent, 0, type(uint256).max, v, r, s);
        bytes32 rr = free.requestLeaf(id, REQ);
        vm.prank(gateway);
        free.anchorRequests(rr);
        vm.roll(START + PROMISE);
        bytes32 dr = free.deliveryLeaf(id, REQ, RESP);
        vm.prank(gateway);
        free.anchorDeliveries(dr);
        vm.roll(SETTLES);
        free.collect(id, CallGuarantee.DeliveryProof(REQ, RESP, rr, new bytes32[](0), dr, new bytes32[](0)));
        assertEq(usd.balanceOf(treasury), 0);
        assertEq(free.feesPaid(), 0);
    }

    function test_fee_doesNotTouchRefund() public {
        bytes32 id = keccak256("f2");
        _buy(id);
        vm.roll(SETTLES + 1);
        uint256 agentBefore = usd.balanceOf(agent);
        cg.refund(id);
        assertEq(usd.balanceOf(agent) - agentBefore, PRICE + PRICE); // price + 100% compensation
        assertEq(usd.balanceOf(treasury), 0);
        assertEq(cg.feesPaid(), 0);
    }

    function test_fee_frozenAboveCap_reverts() public {
        vm.expectRevert(CallGuarantee.BadFee.selector);
        new CallGuarantee(usd, seller, gateway, PROMISE, LIFE, WINDOW, PRICE, 10_000, 1001, treasury);
    }

    function test_fee_atCap_allowed() public {
        CallGuarantee capped =
            new CallGuarantee(usd, seller, gateway, PROMISE, LIFE, WINDOW, PRICE, 10_000, 1000, treasury);
        assertEq(capped.feeBps(), 1000);
        assertEq(capped.MAX_FEE_BPS(), 1000);
    }

    // ------------------------------------------------------------------ stats

    function test_stats_onTimeRate() public {
        assertEq(cg.onTimeRateBps(), 0); // nothing settled yet

        bytes32 a = keccak256("a");
        bytes32 b = keccak256("b");
        _buy(a);
        _buy(b);
        CallGuarantee.DeliveryProof memory pa = _deliver(a);
        vm.roll(SETTLES);
        cg.collect(a, pa); // on time
        vm.roll(SETTLES + 1);
        cg.refund(b); // not on time

        assertEq(cg.delivered(), 1);
        assertEq(cg.refunded(), 1);
        assertEq(cg.onTimeRateBps(), 5000);
    }

    function test_stats_bondAndFreeBond() public {
        _buy(keccak256("s1")); // committed 1e6 of 2e6 bond
        assertEq(cg.bond(), 2e6);
        assertEq(cg.committed(), 1e6);
        assertEq(cg.freeBond(), 1e6);
    }

    // ------------------------------------------------------------------ fuzz

    /// Random mix of collected and refunded tickets. Money stays where the books say it is.
    function testFuzz_accounting_holdsAcrossManyTickets(uint8 nRaw, uint256 seed) public {
        uint256 n = bound(nRaw, 1, 6);
        vm.prank(seller);
        cg.addBond(n * 1e6);
        uint256 bond0 = cg.bond();

        bytes32[] memory ids = new bytes32[](n);
        bool[] memory deliver = new bool[](n);
        CallGuarantee.DeliveryProof[] memory proofs = new CallGuarantee.DeliveryProof[](n);

        for (uint256 i = 0; i < n; i++) {
            ids[i] = keccak256(abi.encode(seed, i));
            deliver[i] = ((seed >> i) & 1) == 1;
            _buy(ids[i]);
        }
        // every price is escrowed, and the bond covers all compensation
        assertEq(usd.balanceOf(address(cg)), bond0 + n * PRICE);
        assertLe(cg.committed(), cg.bond());

        bytes32[] memory rr = new bytes32[](n);
        bytes32[] memory dr = new bytes32[](n);
        for (uint256 i = 0; i < n; i++) {
            if (deliver[i]) rr[i] = _stampReq(ids[i]);
        }
        vm.roll(START + PROMISE);
        for (uint256 i = 0; i < n; i++) {
            if (deliver[i]) {
                dr[i] = _stampDel(ids[i]);
                proofs[i] = CallGuarantee.DeliveryProof(REQ, RESP, rr[i], new bytes32[](0), dr[i], new bytes32[](0));
            }
        }
        vm.roll(SETTLES);
        uint256 paidOut;
        uint256 refundOut;
        for (uint256 i = 0; i < n; i++) {
            if (deliver[i]) {
                cg.collect(ids[i], proofs[i]);
                paidOut += PRICE;
            }
        }
        vm.roll(SETTLES + 1);
        for (uint256 i = 0; i < n; i++) {
            if (!deliver[i]) {
                cg.refund(ids[i]);
                refundOut += PRICE + PRICE;
            }
        }

        uint256 collected = cg.delivered();
        uint256 refunded = cg.refunded();
        assertEq(collected + refunded, n);
        assertEq(cg.committed(), 0);
        assertEq(cg.bond(), bond0 - (n - collected) * PRICE);
        assertEq(usd.balanceOf(address(cg)), cg.bond()); // all escrow left the contract
        assertEq(usd.balanceOf(treasury), cg.feesPaid());
        assertEq(cg.feesPaid(), (collected * PRICE * FEE) / 10_000);
        assertEq(paidOut, collected * PRICE);
        assertEq(refundOut, refunded * 2 * PRICE);
    }
}
