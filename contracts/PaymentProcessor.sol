// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice Records orders for one merchant, paid in the configured DEMO token.
contract PaymentProcessor {
    using SafeERC20 for IERC20;

    enum Status { None, Open, Paid, Refunded }

    struct Request {
        uint256 amount;
        address payer;
        Status status;
    }

    IERC20 public immutable token;
    address public immutable merchant;
    mapping(bytes32 => Request) private requests;

    error InvalidToken();
    error InvalidMerchant();
    error MerchantOnly();
    error ZeroAmount();
    error DuplicateRequest();
    error UnknownRequest();
    error AlreadyPaid();
    error NotPaid();
    error AlreadyRefunded();
    error MerchantCannotPay();

    event RequestCreated(bytes32 indexed id, uint256 amount);
    event PaymentRecorded(bytes32 indexed id, address indexed payer, uint256 amount);
    event RefundRecorded(bytes32 indexed id, address indexed payer, uint256 amount);

    constructor(address tokenAddress, address merchantAddress) {
        if (tokenAddress.code.length == 0) revert InvalidToken();
        if (merchantAddress == address(0)) revert InvalidMerchant();
        token = IERC20(tokenAddress);
        merchant = merchantAddress;
    }

    function createRequest(bytes32 id, uint256 amount) external {
        if (msg.sender != merchant) revert MerchantOnly();
        if (amount == 0) revert ZeroAmount();
        if (requests[id].status != Status.None) revert DuplicateRequest();

        requests[id] = Request(amount, address(0), Status.Open);
        emit RequestCreated(id, amount);
    }

    function pay(bytes32 id) external {
        Request storage request = requests[id];
        if (request.status == Status.None) revert UnknownRequest();
        if (request.status == Status.Paid) revert AlreadyPaid();
        if (request.status == Status.Refunded) revert AlreadyRefunded();
        if (msg.sender == merchant) revert MerchantCannotPay();

        // Both the record and the transfer belong to this transaction. If the
        // token refuses the transfer, these changes are rolled back too.
        request.status = Status.Paid;
        request.payer = msg.sender;
        token.safeTransferFrom(msg.sender, merchant, request.amount);
        emit PaymentRecorded(id, msg.sender, request.amount);
    }

    function refund(bytes32 id) external {
        if (msg.sender != merchant) revert MerchantOnly();
        Request storage request = requests[id];
        if (request.status == Status.None) revert UnknownRequest();
        if (request.status == Status.Open) revert NotPaid();
        if (request.status == Status.Refunded) revert AlreadyRefunded();

        // Both the status update and the token return belong to this transaction.
        // If the transfer fails, the order remains Paid and balances are unchanged.
        request.status = Status.Refunded;
        token.safeTransferFrom(merchant, request.payer, request.amount);
        emit RefundRecorded(id, request.payer, request.amount);
    }

    function getRequest(bytes32 id) external view returns (uint256 amount, address payer, Status status) {
        Request storage request = requests[id];
        return (request.amount, request.payer, request.status);
    }
}
