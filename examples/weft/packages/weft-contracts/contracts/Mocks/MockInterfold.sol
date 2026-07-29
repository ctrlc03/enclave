// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.
pragma solidity 0.8.28;

import { E3 } from "@interfold/contracts/contracts/interfaces/IE3.sol";
import { IInterfold } from "@interfold/contracts/contracts/interfaces/IInterfold.sol";
import { IE3Program } from "@interfold/contracts/contracts/interfaces/IE3Program.sol";
import { IDecryptionVerifier } from "@interfold/contracts/contracts/interfaces/IDecryptionVerifier.sol";
import { IPkVerifier } from "@interfold/contracts/contracts/interfaces/IPkVerifier.sol";

/// @notice Minimal stand-in for the Interfold contract, used by the FLAggregator tests.
/// @dev Only the surface FLAggregator touches is implemented: `request` (which drives
///      `validate`), `getE3` and `getE3Stage`.
contract MockInterfold {
  uint256 public nextE3Id;
  uint8 public paramSet;
  IInterfold.E3Stage public stage = IInterfold.E3Stage.KeyPublished;
  uint256[2] public inputWindow;
  bytes public plaintextOutput;
  bytes32 public committeePublicKey;

  constructor() {
    inputWindow = [block.timestamp, block.timestamp + 1 days];
  }

  function request(address program, bytes calldata customParams) external returns (uint256 e3Id) {
    e3Id = nextE3Id;
    nextE3Id++;

    IE3Program(program).validate(e3Id, 0, bytes("bfv-params"), bytes(""), customParams);
  }

  function setStage(IInterfold.E3Stage newStage) external {
    stage = newStage;
  }

  function setParamSet(uint8 newParamSet) external {
    paramSet = newParamSet;
  }

  function setInputWindow(uint256 opensAt, uint256 closesAt) external {
    inputWindow = [opensAt, closesAt];
  }

  function setCommitteePublicKey(bytes32 key) external {
    committeePublicKey = key;
  }

  function setPlaintextOutput(bytes calldata output) external {
    plaintextOutput = output;
  }

  function getE3Stage(uint256) external view returns (IInterfold.E3Stage) {
    return stage;
  }

  function getE3(uint256) external view returns (E3 memory) {
    return
      E3({
        seed: 0,
        committeeSize: IInterfold.CommitteeSize.Minimum,
        requestBlock: 0,
        inputWindow: inputWindow,
        encryptionSchemeId: bytes32(0),
        e3Program: IE3Program(address(0)),
        paramSet: paramSet,
        customParams: bytes(""),
        decryptionVerifier: IDecryptionVerifier(address(0)),
        pkVerifier: IPkVerifier(address(0)),
        committeePublicKey: committeePublicKey,
        ciphertextOutput: bytes32(0),
        plaintextOutput: plaintextOutput,
        requester: address(0),
        ciphertextCommitment: bytes32(0)
      });
  }
}
