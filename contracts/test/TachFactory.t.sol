// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CallGuarantee} from "../src/CallGuarantee.sol";
import {TachFactory} from "../src/TachFactory.sol";
import {Mock3009} from "./mocks/Mock3009.sol";

contract TachFactoryTest is Test {
    Mock3009 usd;
    TachFactory factory;
    address atlas = makeAddr("atlas");
    address lumen = makeAddr("lumen");
    address gateway = makeAddr("gateway");
    address treasury = makeAddr("treasury");

    function setUp() public {
        usd = new Mock3009();
        factory = new TachFactory(usd, treasury);
    }

    function _params() internal view returns (TachFactory.ListingParams memory) {
        return TachFactory.ListingParams({
            gateway: gateway,
            promiseBlocks: 8,
            ticketLifetime: 10,
            collectWindow: 20,
            price: 1e6,
            compensationBps: 10_000,
            feeBps: 300
        });
    }

    function test_createListing_callerBecomesSeller() public {
        vm.prank(atlas);
        address listing = factory.createListing(_params());
        CallGuarantee cg = CallGuarantee(listing);

        assertEq(cg.seller(), atlas);
        assertEq(cg.gateway(), gateway);
        assertEq(address(cg.token()), address(usd));
        assertEq(cg.promiseBlocks(), 8);
        assertEq(cg.ticketLifetime(), 10);
        assertEq(cg.collectWindow(), 20);
        assertEq(cg.price(), 1e6);
        assertEq(cg.compensationBps(), 10_000);
        assertEq(factory.sellerOf(listing), atlas);
    }

    function test_createListing_emitsEvent() public {
        vm.expectEmit(true, false, false, false, address(factory));
        emit TachFactory.ListingCreated(atlas, address(0), 0); // only the seller topic is checked
        vm.prank(atlas);
        factory.createListing(_params());
    }

    function test_registry_tracksAllAndPerSeller() public {
        vm.prank(atlas);
        address a1 = factory.createListing(_params());
        vm.prank(lumen);
        address l1 = factory.createListing(_params());
        vm.prank(atlas);
        address a2 = factory.createListing(_params());

        assertEq(factory.listingCount(), 3);
        address[] memory all = factory.allListings();
        assertEq(all[0], a1);
        assertEq(all[1], l1);
        assertEq(all[2], a2);

        address[] memory atlasOnes = factory.listingsOf(atlas);
        assertEq(atlasOnes.length, 2);
        assertEq(atlasOnes[0], a1);
        assertEq(atlasOnes[1], a2);
        assertEq(factory.listingsOf(lumen).length, 1);
        assertEq(factory.sellerOf(l1), lumen);
    }

    function test_listingOwnership_onlyItsSellerCanControlIt() public {
        vm.prank(atlas);
        CallGuarantee cg = CallGuarantee(factory.createListing(_params()));

        vm.prank(lumen);
        vm.expectRevert(CallGuarantee.NotSeller.selector);
        cg.setPaused(true);

        vm.prank(lumen);
        vm.expectRevert(CallGuarantee.NotSeller.selector);
        cg.setGateway(lumen);

        vm.prank(atlas);
        cg.setGateway(lumen); // the seller can queue a witness change
        assertEq(cg.pendingGateway(), lumen);
        vm.roll(block.number + cg.gatewayDelay());
        cg.applyGateway();
        assertEq(cg.gateway(), lumen);
    }

    function test_listingsAreIndependent() public {
        vm.prank(atlas);
        CallGuarantee a = CallGuarantee(factory.createListing(_params()));
        vm.prank(lumen);
        CallGuarantee l = CallGuarantee(factory.createListing(_params()));

        vm.prank(atlas);
        a.setPaused(true);
        assertFalse(l.paused());
        assertTrue(a.paused());
    }

    function test_revert_zeroGateway() public {
        TachFactory.ListingParams memory p = _params();
        p.gateway = address(0);
        vm.prank(atlas);
        vm.expectRevert(TachFactory.BadGateway.selector);
        factory.createListing(p);
    }

    function test_revert_zeroTimingOrPrice() public {
        TachFactory.ListingParams memory p = _params();
        p.promiseBlocks = 0;
        vm.prank(atlas);
        vm.expectRevert(TachFactory.BadParams.selector);
        factory.createListing(p);

        p = _params();
        p.ticketLifetime = 0;
        vm.prank(atlas);
        vm.expectRevert(TachFactory.BadParams.selector);
        factory.createListing(p);

        p = _params();
        p.collectWindow = 0;
        vm.prank(atlas);
        vm.expectRevert(TachFactory.BadParams.selector);
        factory.createListing(p);

        p = _params();
        p.price = 0;
        vm.prank(atlas);
        vm.expectRevert(TachFactory.BadParams.selector);
        factory.createListing(p);
    }

    function test_revert_compensationAbove100Percent() public {
        TachFactory.ListingParams memory p = _params();
        p.compensationBps = 10_001;
        vm.prank(atlas);
        vm.expectRevert(TachFactory.BadParams.selector);
        factory.createListing(p);
    }

    function test_emptyRegistry() public view {
        assertEq(factory.listingCount(), 0);
        assertEq(factory.allListings().length, 0);
        assertEq(factory.listingsOf(atlas).length, 0);
    }
}
