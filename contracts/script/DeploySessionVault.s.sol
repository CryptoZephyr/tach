// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SessionVault} from "../src/SessionVault.sol";

/// Deploys SessionVault on Aevum testnet. Keys come from env only: MY_PRIVATE_KEY.
contract DeploySessionVault is Script {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483; // Aevum testnet, 6 decimals

    function run() external returns (SessionVault vault) {
        uint256 pk = vm.envUint("MY_PRIVATE_KEY");
        vm.startBroadcast(pk);
        vault = new SessionVault(IERC20(TUSD8));
        vm.stopBroadcast();
        console.log("SessionVault:", address(vault));
    }
}
