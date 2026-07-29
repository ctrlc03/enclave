// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.
pragma solidity 0.8.28;

import { IVerifier } from "../WeftVerifier.sol";

/// @notice Stand-in for the generated Honk verifier.
/// @dev Lets the `publishInput` behaviour tests run without generating a real proof,
///      which takes ~90s. It also records the public inputs it was called with, so a
///      test can assert the contract pinned `max_grad_int` to the round's scale factor.
///      Real proof verification is covered separately by the fixture test.
contract MockBoundsVerifier is IVerifier {
  bool public shouldVerify = true;
  bytes32[] public lastPublicInputs;

  function setShouldVerify(bool value) external {
    shouldVerify = value;
  }

  function lastPublicInputsLength() external view returns (uint256) {
    return lastPublicInputs.length;
  }

  function verify(bytes calldata, bytes32[] calldata publicInputs) external returns (bool) {
    lastPublicInputs = publicInputs;
    return shouldVerify;
  }
}
