// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CallGuarantee} from "./CallGuarantee.sol";

/// @title TachFactory: anyone can list a guaranteed call by deploying their own CallGuarantee.
/// @notice The caller of createListing becomes the seller of that listing. There is no allowlist: the buyer
///         protection is in each CallGuarantee (escrow, bond, refund by default), not in who may list.
contract TachFactory {
    struct ListingParams {
        address gateway;
        uint64 promiseBlocks;
        uint64 ticketLifetime;
        uint64 collectWindow;
        uint96 price;
        uint16 compensationBps; // 10000 = compensation equal to the price
        uint16 feeBps; // seller fee on collect, capped at MAX_FEE_BPS, frozen per listing
    }

    IERC20 public immutable token;
    address public immutable feeRecipient;

    address[] private _listings;
    mapping(address => address[]) private _listingsBySeller;
    mapping(address => address) public sellerOf;

    event ListingCreated(address indexed seller, address indexed listing, uint256 index);

    error BadGateway();
    error BadParams();

    constructor(IERC20 token_, address feeRecipient_) {
        token = token_;
        feeRecipient = feeRecipient_;
    }

    function createListing(ListingParams calldata p) external returns (address listing) {
        if (p.gateway == address(0)) revert BadGateway();
        if (p.promiseBlocks == 0 || p.ticketLifetime == 0 || p.collectWindow == 0 || p.price == 0) {
            revert BadParams();
        }
        if (p.compensationBps > 10_000) revert BadParams();

        listing = address(
            new CallGuarantee(
                token,
                msg.sender,
                p.gateway,
                p.promiseBlocks,
                p.ticketLifetime,
                p.collectWindow,
                p.price,
                p.compensationBps,
                p.feeBps,
                feeRecipient
            )
        );

        uint256 index = _listings.length;
        _listings.push(listing);
        _listingsBySeller[msg.sender].push(listing);
        sellerOf[listing] = msg.sender;

        emit ListingCreated(msg.sender, listing, index);
    }

    function listingCount() external view returns (uint256) {
        return _listings.length;
    }

    function allListings() external view returns (address[] memory) {
        return _listings;
    }

    function listingsOf(address seller) external view returns (address[] memory) {
        return _listingsBySeller[seller];
    }
}
