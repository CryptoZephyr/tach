// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice Test-only stand-in for tUSD8: 6 decimals, open mint, and an EIP-3009-style receiveWithAuthorization.
///         The signature covers the plain parameters. Live runs use the real tUSD8 and its EIP-712 domain.
///         Never deploy to testnet.
contract Mock3009 is ERC20 {
    mapping(bytes32 => bool) public used;

    constructor() ERC20("tUSD8", "tUSD8") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256,
        uint256,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        require(msg.sender == to, "caller must be payee");
        require(!used[nonce], "nonce used");
        bytes32 d = keccak256(abi.encode(from, to, value, nonce));
        require(ECDSA.recover(d, v, r, s) == from, "bad sig");
        used[nonce] = true;
        _transfer(from, to, value);
    }
}
