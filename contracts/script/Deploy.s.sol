// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TachFactory} from "../src/TachFactory.sol";

/// Deploys TachFactory on Aevum testnet. Keys come from env only: MY_PRIVATE_KEY, MY_PUBLIC_ADDRESS (fee treasury).
contract Deploy is Script {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483; // Aevum testnet, 6 decimals

    function run() external returns (TachFactory factory) {
        uint256 pk = vm.envUint("MY_PRIVATE_KEY");
        address treasury = vm.envAddress("MY_PUBLIC_ADDRESS");

        vm.startBroadcast(pk);
        factory = new TachFactory(IERC20(TUSD8), treasury);
        vm.stopBroadcast();

        console.log("TachFactory:", address(factory));
        console.log("feeRecipient:", treasury);
    }
}
