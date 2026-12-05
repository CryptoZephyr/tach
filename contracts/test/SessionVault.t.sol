// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CallGuarantee} from "../src/CallGuarantee.sol";
import {SessionVault} from "../src/SessionVault.sol";
import {Mock3009} from "./mocks/Mock3009.sol";

contract SessionVaultTest is Test {
    Mock3009 usd;
    SessionVault vault;
    CallGuarantee atlas; // price 1e6
    CallGuarantee lumen; // price 2e6
    address owner;
    address agent;
    uint256 agentKey;
    address stranger = makeAddr("stranger");
    address seller = makeAddr("seller");
    address gateway = makeAddr("gateway");
    uint96 constant P1 = 1e6;
    uint96 constant P2 = 2e6;

    function setUp() public {
        vm.warp(1_800_000_000);
        (agent, agentKey) = makeAddrAndKey("agent");
        owner = address(this);
        usd = new Mock3009();
        vault = new SessionVault(usd);
        atlas = new CallGuarantee(usd, seller, gateway, 8, 10, 20, P1, 10_000, 0, owner);
        lumen = new CallGuarantee(usd, seller, gateway, 15, 10, 20, P2, 10_000, 0, owner);

        usd.mint(owner, 100e6);
        usd.approve(address(vault), type(uint256).max);
        vault.deposit(50e6);

        vault.setSession(agent, 2e6, 3e6, uint64(block.timestamp + 7 days));
        vault.setAllowed(agent, address(atlas), true);
        vault.setAllowed(agent, address(lumen), true);
    }

    // ------------------------------------------------------------------ funding

    function test_deposit_and_withdraw_ownerOnly() public {
        assertEq(usd.balanceOf(address(vault)), 50e6);
        vm.prank(stranger);
        vm.expectRevert(SessionVault.NotOwner.selector);
        vault.withdraw(1);

        vault.withdraw(10e6);
        assertEq(usd.balanceOf(address(vault)), 40e6);
    }

    // ------------------------------------------------------------------ draws

    function test_draw_sendsListingPrice_toAgent() public {
        vm.prank(agent);
        uint256 amt = vault.draw(address(atlas));
        assertEq(amt, P1);
        assertEq(usd.balanceOf(agent), P1);
        assertEq(vault.remainingToday(agent), 3e6 - P1);
    }

    function test_draw_notAllowlisted_reverts() public {
        CallGuarantee other = new CallGuarantee(usd, seller, gateway, 8, 10, 20, P1, 10_000, 0, owner);
        vm.prank(agent);
        vm.expectRevert(SessionVault.NotAllowlisted.selector);
        vault.draw(address(other));
    }

    function test_draw_noSession_reverts() public {
        vm.prank(stranger);
        vm.expectRevert(SessionVault.NoSession.selector);
        vault.draw(address(atlas));
    }

    function test_perCallCap_blocksExpensiveListing() public {
        // lumen costs 2e6; tighten the cap to 1e6
        vault.setSession(agent, P1, 3e6, uint64(block.timestamp + 7 days));
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(SessionVault.OverPerCall.selector, P2, P1));
        vault.draw(address(lumen));
    }

    function test_loweringDailyCapBelowSpend_leavesZero_notUnderflow() public {
        vm.startPrank(agent);
        vault.draw(address(atlas));
        vault.draw(address(atlas));
        vm.stopPrank();
        // 2e6 spent today. The owner lowers the cap to 1e6 (the per-call cap of 1e6 must stay within it).
        vault.setSession(agent, 1e6, 1e6, uint64(block.timestamp + 7 days));
        assertEq(vault.remainingToday(agent), 0);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(SessionVault.OverDaily.selector, P1, uint96(0)));
        vault.draw(address(atlas));
        // The next day the full lowered cap is available again.
        vm.warp(block.timestamp + 1 days);
        assertEq(vault.remainingToday(agent), 1e6);
    }

    function test_dailyCap_stopsThenResetsNextDay() public {
        // daily cap 3e6: atlas (1e6) x3 fits, a fourth does not
        vm.startPrank(agent);
        vault.draw(address(atlas));
        vault.draw(address(atlas));
        vault.draw(address(atlas));
        vm.expectRevert(abi.encodeWithSelector(SessionVault.OverDaily.selector, P1, uint96(0)));
        vault.draw(address(atlas));
        vm.stopPrank();

        vm.warp(block.timestamp + 1 days);
        assertEq(vault.remainingToday(agent), 3e6);
        vm.prank(agent);
        vault.draw(address(atlas));
        assertEq(usd.balanceOf(agent), 4e6);
    }

    function test_expiry_blocksDraws() public {
        vm.warp(block.timestamp + 7 days + 1);
        vm.prank(agent);
        vm.expectRevert(SessionVault.Expired.selector);
        vault.draw(address(atlas));
    }

    function test_revoke_isInstant() public {
        vm.prank(agent);
        vault.draw(address(atlas));
        vault.revoke(agent);
        vm.prank(agent);
        vm.expectRevert(SessionVault.Inactive.selector);
        vault.draw(address(atlas));
    }

    function test_insufficientVault_reverts() public {
        vault.withdraw(50e6); // empty the vault
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(SessionVault.InsufficientVault.selector, 0, P1));
        vault.draw(address(atlas));
    }

    // ------------------------------------------------------------------ admin

    function test_admin_ownerOnly() public {
        vm.startPrank(stranger);
        vm.expectRevert(SessionVault.NotOwner.selector);
        vault.setSession(agent, 1, 1, 0);
        vm.expectRevert(SessionVault.NotOwner.selector);
        vault.setAllowed(agent, address(atlas), false);
        vm.expectRevert(SessionVault.NotOwner.selector);
        vault.revoke(agent);
        vm.stopPrank();
    }

    function test_setSession_rejectsBadCaps() public {
        vm.expectRevert(SessionVault.BadCaps.selector);
        vault.setSession(agent, 0, 1e6, 0);
        vm.expectRevert(SessionVault.BadCaps.selector);
        vault.setSession(agent, 3e6, 2e6, 0);
    }

    function test_allowlist_canBeRemoved() public {
        vault.setAllowed(agent, address(atlas), false);
        vm.prank(agent);
        vm.expectRevert(SessionVault.NotAllowlisted.selector);
        vault.draw(address(atlas));
    }

    // ------------------------------------------------------------------ end to end

    /// Draw from the vault, then the agent key signs the EIP-3009 authorization and buys a guaranteed call.
    function test_drawThenBuy_endToEnd() public {
        usd.mint(seller, 10e6);
        vm.startPrank(seller);
        usd.approve(address(atlas), type(uint256).max);
        atlas.addBond(2e6);
        vm.stopPrank();

        vm.prank(agent);
        vault.draw(address(atlas));

        bytes32 id = keccak256("e2e");
        bytes32 nonce = atlas.purchaseNonce(id);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(agentKey, keccak256(abi.encode(agent, address(atlas), uint256(P1), nonce)));
        vm.prank(agent);
        atlas.buy(id, agent, 0, type(uint256).max, v, r, s);

        assertEq(usd.balanceOf(agent), 0);
        assertEq(usd.balanceOf(address(atlas)), 2e6 + P1); // seller bond plus escrowed price
        assertEq(atlas.committed(), P1); // compensation reserved from the seller bond
    }
}
