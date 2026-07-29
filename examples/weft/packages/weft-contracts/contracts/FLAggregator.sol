// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.
pragma solidity 0.8.28;

import { IRiscZeroVerifier } from "risc0/IRiscZeroVerifier.sol";
import { IE3Program } from "@interfold/contracts/contracts/interfaces/IE3Program.sol";
import { IInterfold } from "@interfold/contracts/contracts/interfaces/IInterfold.sol";
import { E3 } from "@interfold/contracts/contracts/interfaces/IE3.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { LazyIMTData, InternalLazyIMT, PoseidonT3 } from "@zk-kit/lazy-imt.sol/InternalLazyIMT.sol";
import { IVerifier } from "./WeftVerifier.sol";

/// @title FLAggregator
/// @notice E3 Program for WEFT: one federated-learning round per E3.
/// @dev Each client publishes a single BFV ciphertext holding its clamped, quantized
///      gradient vector. The guest sums the ciphertexts, the committee threshold-decrypts
///      the sum, and the `1/n` FedAvg scalar is applied off-chain.
///
///      The contract's job is to (a) pin the round parameters so the aggregate cannot
///      silently wrap around the plaintext modulus, and (b) accumulate the published
///      inputs into the Merkle tree the RISC Zero journal is bound to.
contract FLAggregator is IE3Program, Ownable {
  using InternalLazyIMT for LazyIMTData;

  /// @notice Round parameters, fixed at request time and enforced for every input.
  /// @dev There is deliberately no privileged requester recorded here. Anyone who pays
  ///      the Interfold fee can open a round, and the plaintext aggregate is published
  ///      on-chain for anyone to read -- so an owner field would name an authority that
  ///      does not exist.
  /// @param numClients Number of participants expected in this round.
  /// @param modelSize Number of gradient values (must fit in one ciphertext).
  /// @param scaleFactor Fixed-point scale S: `grad_int = round(grad * S)`.
  /// @param paramSet The BFV preset the round was sized against; checked against the E3.
  struct RoundConfig {
    uint32 numClients;
    uint32 modelSize;
    uint32 scaleFactor;
    uint8 paramSet;
  }

  /// @notice Encryption scheme ID used for the WEFT program.
  bytes32 public constant ENCRYPTION_SCHEME_ID = keccak256("fhe.rs:BFV");

  /// @notice Depth of the published-input Merkle tree.
  uint8 public constant TREE_DEPTH = 20;

  /// @notice `paramSet` values, mirroring `IInterfold.ParamSet` / `e3_fhe_params::BfvPreset`.
  uint8 public constant PARAM_SET_INSECURE_512 = 0;
  uint8 public constant PARAM_SET_SECURE_8192 = 1;

  /// @dev Threshold-BFV plaintext moduli, mirroring `crates/fhe-params/src/constants.rs`.
  ///      These are NOT free parameters: they are properties of the compiled circuits, so
  ///      a round is sized against them rather than the other way around.
  uint256 private constant PLAINTEXT_MODULUS_INSECURE_512 = 100;
  uint256 private constant PLAINTEXT_MODULUS_SECURE_8192 = 1000000;

  /// @dev Ring degree per preset — the number of gradients one ciphertext can carry.
  uint256 private constant SLOTS_INSECURE_512 = 512;
  uint256 private constant SLOTS_SECURE_8192 = 8192;

  /// @dev `|center_t(q mod t)|` per preset, mirroring `Q_MOD_T_CENTERED` in the Noir
  ///      configs. Needed to derive the quotient bound the proof is checked against.
  uint256 private constant Q_MOD_T_MAGNITUDE_INSECURE_512 = 7;
  uint256 private constant Q_MOD_T_MAGNITUDE_SECURE_8192 = 418497;

  IInterfold public interfold;
  IRiscZeroVerifier public verifier;
  bytes32 public imageId;

  /// @notice Verifies the input-validity proof accompanying each submission.
  /// @dev Proves the payload is a well-formed BFV encryption AND that the gradients it
  ///      encodes are inside the round's clamp. Without it a participant could submit an
  ///      arbitrarily large gradient and skew the aggregate, and no on-chain check could
  ///      detect it, because the payload is a ciphertext.
  IVerifier public immutable boundsVerifier;

  mapping(address caller => bool authorized) public authorizedContracts;
  mapping(uint256 e3Id => bytes32 paramsHash) public paramsHashes;
  mapping(uint256 e3Id => RoundConfig config) public rounds;
  mapping(uint256 e3Id => LazyIMTData inputTree) public inputs;
  mapping(uint256 e3Id => uint256 count) public inputCounts;
  mapping(uint256 e3Id => mapping(address client => bool hasSubmitted)) public submitted;

  error CallerNotAuthorized();
  error E3AlreadyInitialized();
  error E3DoesNotExist();
  error VerifierAddressZero();
  error EmptyInputData();
  error InvalidBoundsProof();
  error InvalidNumClients();
  error InvalidModelSize(uint256 modelSize, uint256 slots);
  error InvalidScaleFactor();
  error UnsupportedParamSet(uint8 paramSet);
  error ParamSetMismatch(uint8 expected, uint8 actual);
  error OverflowInvariantViolated(uint256 accumulated, uint256 bound);
  error KeyNotPublished(uint256 e3Id);
  error InputWindowNotOpen(uint256 e3Id, uint256 opensAt);
  error InputDeadlineReached(uint256 e3Id, uint256 deadline);
  error RoundAlreadyFull(uint256 e3Id, uint256 numClients);
  error DuplicateSubmission(uint256 e3Id, address client);

  event InputPublished(uint256 indexed e3Id, bytes data, uint256 index);
  event RoundConfigured(uint256 indexed e3Id, uint32 numClients, uint32 modelSize, uint32 scaleFactor);

  /// @notice Initialize the contract, binding it to a specified RISC Zero verifier.
  /// @param _interfold The Interfold contract address
  /// @param _verifier The RISC Zero verifier address
  /// @param _imageId The image ID for the guest program
  constructor(IInterfold _interfold, IRiscZeroVerifier _verifier, IVerifier _boundsVerifier, bytes32 _imageId) Ownable(msg.sender) {
    require(address(_verifier) != address(0), VerifierAddressZero());
    require(address(_boundsVerifier) != address(0), VerifierAddressZero());

    interfold = _interfold;
    verifier = _verifier;
    boundsVerifier = _boundsVerifier;
    imageId = _imageId;
    authorizedContracts[address(_interfold)] = true;
  }

  /// @notice Set the image ID of the guest program.
  /// @param _imageId The new image ID
  function setImageId(bytes32 _imageId) external onlyOwner {
    imageId = _imageId;
  }

  /// @inheritdoc IE3Program
  /// @dev `customParams` is ABI-encoded as
  ///      `(uint32 numClients, uint32 modelSize, uint32 scaleFactor, uint8 paramSet)`.
  ///      `e3ProgramParams` carries the BFV parameters chosen by Interfold and is only hashed —
  ///      the RISC Zero journal is bound to that hash.
  function validate(
    uint256 e3Id,
    uint256,
    bytes calldata e3ProgramParams,
    bytes calldata,
    bytes calldata customParams
  ) external returns (bytes32) {
    require(authorizedContracts[msg.sender] || msg.sender == owner(), CallerNotAuthorized());
    require(paramsHashes[e3Id] == bytes32(0), E3AlreadyInitialized());

    RoundConfig memory config;
    (config.numClients, config.modelSize, config.scaleFactor, config.paramSet) = abi.decode(customParams, (uint32, uint32, uint32, uint8));

    _validateRoundConfig(config);

    paramsHashes[e3Id] = keccak256(e3ProgramParams);
    rounds[e3Id] = config;

    inputs[e3Id]._init(TREE_DEPTH);

    emit RoundConfigured(e3Id, config.numClients, config.modelSize, config.scaleFactor);

    return ENCRYPTION_SCHEME_ID;
  }

  /// @notice Check a round's parameters against the BFV preset it declares.
  /// @param config The decoded round configuration
  function _validateRoundConfig(RoundConfig memory config) internal pure {
    (uint256 plaintextModulus, uint256 slots) = presetParameters(config.paramSet);

    // A round of one reveals that client's own gradients on decryption.
    require(config.numClients >= 2, InvalidNumClients());
    require(config.modelSize >= 1 && config.modelSize <= slots, InvalidModelSize(config.modelSize, slots));
    require(config.scaleFactor > 0, InvalidScaleFactor());

    // Overflow safety: the sum of n quantized gradients must stay inside (-t/2, t/2),
    // otherwise it wraps modulo t and the two's-complement decode silently returns
    // the wrong sign. With the gradient clamp G = 1.0, `max_grad_int` is `scaleFactor`.
    uint256 accumulated = uint256(config.numClients) * uint256(config.scaleFactor);
    uint256 bound = plaintextModulus / 2;
    require(accumulated < bound, OverflowInvariantViolated(accumulated, bound));
  }

  /// @notice Publish one client's encrypted gradient vector.
  /// @dev `data` is ABI-encoded as `(bytes proof, bytes ciphertext)`. The proof is the
  ///      folded input-validity proof; the ciphertext is the serialized BFV ciphertext
  ///      (WEFT v1 is single-ciphertext, so there is exactly one per client per round).
  /// @param e3Id The e3 id for which to publish input
  /// @param data ABI-encoded `(proof, ciphertext)`
  function publishInput(uint256 e3Id, bytes memory data) external {
    RoundConfig memory config = rounds[e3Id];
    require(paramsHashes[e3Id] != bytes32(0), E3DoesNotExist());

    E3 memory e3 = interfold.getE3(e3Id);

    require(interfold.getE3Stage(e3Id) == IInterfold.E3Stage.KeyPublished, KeyNotPublished(e3Id));
    require(block.timestamp >= e3.inputWindow[0], InputWindowNotOpen(e3Id, e3.inputWindow[0]));
    require(block.timestamp <= e3.inputWindow[1], InputDeadlineReached(e3Id, e3.inputWindow[1]));

    // The overflow invariant was checked against the preset the round declared;
    // reject the round if Interfold recorded a different one.
    require(e3.paramSet == config.paramSet, ParamSetMismatch(config.paramSet, e3.paramSet));

    require(data.length > 0, EmptyInputData());
    require(inputCounts[e3Id] < config.numClients, RoundAlreadyFull(e3Id, config.numClients));
    require(!submitted[e3Id][msg.sender], DuplicateSubmission(e3Id, msg.sender));

    (bytes memory proof, bytes memory ciphertext) = abi.decode(data, (bytes, bytes));
    require(ciphertext.length > 0, EmptyInputData());

    _verifyBounds(proof, config, e3.committeePublicKey);

    submitted[e3Id][msg.sender] = true;
    inputCounts[e3Id] += 1;

    uint256 index = inputs[e3Id].numberOfLeaves;
    inputs[e3Id]._insert(PoseidonT3.hash([uint256(keccak256(ciphertext)), index]));

    // Only the ciphertext is published; the proof has done its job on-chain and the
    // secure process never needs it.
    emit InputPublished(e3Id, ciphertext, index);
  }

  /// @notice Check the input-validity proof binds to this round.
  /// @dev The fold circuit's public inputs are `[max_grad_int, quotient_bound, pk_commitment]`,
  ///      and every one of them is supplied by the contract rather than the submitter:
  ///      - `max_grad_int` comes from the round's stored scale factor, so a proof valid
  ///        for a looser clamp of the prover's choosing does not verify here;
  ///      - `pk_commitment` comes from the E3's committee key, so a ciphertext encrypted
  ///        under some other committee does not verify either.
  ///      A submitter controls only the proof bytes.
  /// @param proof The folded proof
  /// @param config The round's stored configuration
  /// @param committeePublicKey The E3's committee key commitment
  function _verifyBounds(bytes memory proof, RoundConfig memory config, bytes32 committeePublicKey) internal {
    bytes32[] memory publicInputs = new bytes32[](3);
    publicInputs[0] = bytes32(uint256(config.scaleFactor));
    publicInputs[1] = bytes32(_quotientBound(config.scaleFactor, config.paramSet));
    publicInputs[2] = committeePublicKey;

    // The generated Honk verifier reverts with its own internal errors on a malformed
    // or invalid proof rather than returning false, so both outcomes are normalised to
    // one error the client can act on.
    try boundsVerifier.verify(proof, publicInputs) returns (bool verified) {
      require(verified, InvalidBoundsProof());
    } catch {
      revert InvalidBoundsProof();
    }
  }

  /// @notice `ceil((|q mod t| * maxGradInt + t/2) / t) + 1`, matching the SDK.
  /// @dev Must agree exactly with `quotientBoundFor` in packages/weft-sdk, or every
  ///      proof fails verification. The integration test in
  ///      `tests/bounds-proof.test.ts` is what keeps the two honest.
  /// @param maxGradInt The round's clamp
  /// @param paramSet The round's BFV preset
  function _quotientBound(uint32 maxGradInt, uint8 paramSet) internal pure returns (uint256) {
    (uint256 plaintextModulus, ) = presetParameters(paramSet);
    uint256 magnitude = paramSet == PARAM_SET_INSECURE_512 ? Q_MOD_T_MAGNITUDE_INSECURE_512 : Q_MOD_T_MAGNITUDE_SECURE_8192;

    uint256 numerator = magnitude * uint256(maxGradInt) + plaintextModulus / 2;
    return (numerator + plaintextModulus - 1) / plaintextModulus + 1;
  }

  /// @inheritdoc IE3Program
  function verify(uint256 e3Id, bytes32 ciphertextOutputHash, bytes memory proof) external override returns (bool) {
    require(paramsHashes[e3Id] != bytes32(0), E3DoesNotExist());

    bytes32 root = bytes32(inputs[e3Id]._root());
    bytes memory journal = new bytes(396); // (32 + 1) * 4 * 3

    encodeLengthPrefixAndHash(journal, 0, ciphertextOutputHash);
    encodeLengthPrefixAndHash(journal, 132, paramsHashes[e3Id]);
    encodeLengthPrefixAndHash(journal, 264, root);

    verifier.verify(proof, imageId, sha256(journal));
    return true;
  }

  /// @notice Plaintext modulus and slot count of a BFV preset.
  /// @param paramSet The preset identifier
  /// @return plaintextModulus The preset's threshold-BFV plaintext modulus `t`
  /// @return slots The ring degree — the maximum model size for a round
  function presetParameters(uint8 paramSet) public pure returns (uint256 plaintextModulus, uint256 slots) {
    if (paramSet == PARAM_SET_INSECURE_512) return (PLAINTEXT_MODULUS_INSECURE_512, SLOTS_INSECURE_512);
    if (paramSet == PARAM_SET_SECURE_8192) return (PLAINTEXT_MODULUS_SECURE_8192, SLOTS_SECURE_8192);
    revert UnsupportedParamSet(paramSet);
  }

  /// @notice Largest scale factor `S` a round can use without risking overflow.
  /// @dev Coordinators should call this when sizing a round rather than picking `S` by hand.
  /// @param paramSet The preset identifier
  /// @param numClients Number of participants
  /// @return The largest `S` satisfying `numClients * S < t / 2`, or 0 if none exists
  function maxScaleFactor(uint8 paramSet, uint32 numClients) external pure returns (uint256) {
    if (numClients == 0) return 0;
    (uint256 plaintextModulus, ) = presetParameters(paramSet);
    if (plaintextModulus / 2 == 0) return 0;
    return (plaintextModulus / 2 - 1) / numClients;
  }

  /// @notice Current root of the published-input tree for a round.
  /// @param e3Id The E3 program ID
  /// @return The Merkle root committed to by the RISC Zero journal
  function inputRoot(uint256 e3Id) external view returns (uint256) {
    return inputs[e3Id]._root();
  }

  /// @notice Encode length prefix and hash
  /// @param journal The journal to encode into
  /// @param startIndex The start index in the journal
  /// @param hashVal The hash value to encode
  function encodeLengthPrefixAndHash(bytes memory journal, uint256 startIndex, bytes32 hashVal) internal pure {
    journal[startIndex] = 0x20;
    startIndex += 4;
    for (uint256 i = 0; i < 32; i++) {
      journal[startIndex + i * 4] = hashVal[i];
    }
  }
}
