// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CallGuarantee} from "../src/CallGuarantee.sol";

/// Runs buy() against the real tUSD8 on the Aevum testnet fork, signing the EIP-712 TransferWithAuthorization
/// digest the live token expects. Skipped unless AEVUM_FORK=1, so the default run stays offline.
contract CallGuaranteeLiveTest is Test {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    // receiveWithAuthorization hashes its own type, not TransferWithAuthorization
    bytes32 constant RWA_TYPEHASH =
        keccak256("ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)");
    uint96 constant PRICE = 1e6;
    IERC20 token = IERC20(TUSD8);
    CallGuarantee cg;
    address seller = makeAddr("atlas");
    address gateway = makeAddr("gateway");
    address treasury = makeAddr("treasury");
    address agent;
    uint256 agentKey;

    modifier onlyFork() {
        if (!vm.envOr("AEVUM_FORK", false)) {
            vm.skip(true);
        }
        _;
    }

    function setUp() public {
        if (!vm.envOr("AEVUM_FORK", false)) return;
        vm.createSelectFork("https://rpc-test.qday.info");
        (agent, agentKey) = makeAddrAndKey("agent");
        cg = new CallGuarantee(token, seller, gateway, 8, 10, 20, PRICE, 10_000, 300, treasury);
        deal(TUSD8, agent, 10e6);
        deal(TUSD8, seller, 10e6);
        vm.startPrank(seller);
        token.approve(address(cg), type(uint256).max);
        cg.addBond(2e6);
        vm.stopPrank();
    }

    function _digest(bytes32 nonce) internal view returns (bytes32) {
        // from, to, value, validAfter, validBefore, nonce
        bytes32 structHash = keccak256(
            abi.encode(RWA_TYPEHASH, agent, address(cg), uint256(PRICE), uint256(0), type(uint256).max, nonce)
        );
        bytes32 domain = _domainSeparator();
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _domainSeparator() internal view returns (bytes32) {
        (bool ok, bytes memory out) = TUSD8.staticcall(abi.encodeWithSignature("DOMAIN_SEPARATOR()"));
        require(ok, "no DOMAIN_SEPARATOR");
        return abi.decode(out, (bytes32));
    }

    function test_live_buyWithEip712Authorization() public onlyFork {
        bytes32 id = keccak256("live-1");
        bytes32 nonce = cg.purchaseNonce(id);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentKey, _digest(nonce));

        uint256 agentBefore = token.balanceOf(agent);
        cg.buy(id, agent, 0, type(uint256).max, v, r, s);

        assertEq(agentBefore - token.balanceOf(agent), PRICE);
        assertEq(token.balanceOf(address(cg)), 2e6 + PRICE);
        assertEq(cg.committed(), PRICE);
    }

    function test_live_domainSeparatorMatchesNameVersionChain() public onlyFork {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("tUSD8"),
                keccak256("2"),
                uint256(44005),
                TUSD8
            )
        );
        assertEq(_domainSeparator(), expected);
    }
}
