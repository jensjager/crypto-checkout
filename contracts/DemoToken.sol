// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Local test token. All units are minted once, at deployment.
contract DemoToken is ERC20 {
    /// @param initialSupply Amount in the token's smallest units (18 decimals).
    constructor(address recipient, uint256 initialSupply) ERC20("Demo Token", "DEMO") {
        _mint(recipient, initialSupply);
    }
}
