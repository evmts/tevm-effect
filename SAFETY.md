# Safety review

Each row covers the complete file, including every finalizer and mutation. Review
the diff before replacing a digest with the SHA-256 of the new bytes. Run
`python3 scripts/check-safety-audit.py` at the repository root. Evidence descends
from [FV] model proof through [FUZZ] differential execution and [TEST] regression
to [ARG] manual reasoning. Evidence applies to the named property only. Source
hashes detect changes but cannot establish correspondence with a model.

| Module | Tier | Evidence or review obligation | SHA-256 |
| --- | --- | --- | --- |
| src/actions/contract.vibe | [ARG] | RPC callers supply parameters and trust transport result types. Validate untrusted peers before using results. | 8d619026a9c19404fa3fa8beab7e5a3d2766909b37c7d5bba3cd192761218704 |
| src/actions/debug.vibe | [ARG] | RPC callers supply parameters and trust transport result types. Validate untrusted peers before using results. | 99cedf2db3f71cc4c6834fa7f007f03f68cb26bb7f5568821de54d21928ac87c |
| src/actions/engine.vibe | [ARG] | RPC callers supply parameters and trust transport result types. Validate untrusted peers before using results. | bc4d00750f7deab34956944902510181dde3c9bfbc95e9859060872ae2d56798 |
| src/actions/eth.vibe | [ARG] | RPC callers supply parameters and trust transport result types. Validate untrusted peers before using results. | ec518acf69ccbc3c331e556a89dff5a5f102e10af23f7ce7b01411e9b296c08e |
| src/actions/impersonation.vibe | [TEST] | action-boundaries.test.vibe checks overlapping scopes, failed starts and final cleanup. | bd13ef111e1b4a62871969b4db239a69add48745a3793e9a832d3a27a58ac7d1 |
| src/actions/light.vibe | [ARG] | RPC callers supply parameters and trust transport result types. Validate untrusted peers before using results. | cd9652b2feb60ed0fce018616d7f04fd3cc9b65f8ca0fb989853c4eaae62897d |
| src/actions/quantity.vibe | [TEST] | action-boundaries.test.vibe checks invalid quantities fail before any transport call. | ec5e6b279cb1b937b091bb3a550b2ace480a21baf7e17ff6c5cf80428e39d98f |
| src/actions/tevm.vibe | [FUZZ] | verify/state.mjs checks mutation and typed rejection of consumed snapshot IDs. | 0a8a5a8cf13a25c2a7bbe96ab1f0739e03748b5a1698e271bc249cf6d51600b9 |
| src/errors.vibe | [TEST] | transport-errors.test.ts covers wire codes, locally constructed reverts and diagnostic data. Validate the peer response before classifying it. | b2de77470bee742310666f7de8c5468fb14cffeb077bbf9bf4a2a30331adc407 |
| src/hex.vibe | [ARG] | JSON and hex conversions cross untrusted input boundaries. Validate sizes before decoding. | c3a9b91f855fd25555bfc2fd4379806f35fd98c24588d760c5fe984ea948d428 |
| src/index.vibe | [ARG] | Public declarations and exports define trust boundaries. Type assertions cannot validate wire data. | 5d4228e8ccab865a081bb4ac9aa4ce54078be8ece218ce11efc6036385741650 |
| src/layers.vibe | [FV] | Scope.dependencies models Common and backend availability for engine, transport and codec. | 04f8e8f4baca411e65ea19dd407eff440f42563e051e1bcf091d0a6d5d6fadaf |
| src/platform/full-client.ts | [TEST] | wasm.test.vibe covers all seven full-client fields, including false. A defined value disables legacy fallback. Keep this list aligned with NativeNodeConfig. | 381e1c971e9f077f2841e3c42b7875e65aa90e63170a0f0fdaeb5c2d32bcc649 |
| src/platform/locate-zevm.ts | [ARG] | Trust only configured platform adapters and module locations. Review handle ownership on changes. | 404ecb53d877c87b1a03dde942eb55c9a4c64aaadd8dbf7851f89b26e4eb67de |
| src/platform/node-backend.ts | [ARG] | Module paths and addon environment are process-wide trusted inputs. | 7bd768cb997a971f9f1c29278dbf93aab8076ff7dfecd3e3860f1c3a6f2aa673 |
| src/platform/node-server.ts | [TEST] | optional-peers.test.ts exercises lazy @effect/platform-node loading and real HTTP serving. | c54780029f267f70d6db845cafec006e7d326247f71c5a098e841a1768ef6e72 |
| src/platform/node.vibe | [FV] | Scope.drain models explicit and scoped close. The full-client check runs before acquisition. Both close paths claim the same raw handle through closeOnce. Do not use escaped handles. | ea6253d47751b652164ace5604b132f534112c4f013f7c30dd0a9fe83fcdd913 |
| src/platform/wasm-backend.ts | [ARG] | Treat injected WASM bindings as trusted code. Review returned pointers and ownership on ABI changes. | 1382daba6373f07ca6a2db1d73c514075f6d8254e210beb0fe7553bf783f53f9 |
| src/platform/wasm.vibe | [TEST] | wasm.test.vibe verifies rejection of native settings before allocation. Both release paths use closeOnce on the same handle. The injected factory owns native cleanup. | 48ce36c1195a96ee99f7d6cdd64459ba63750c692a9d69673f78df73f54b5d6d |
| src/platform/zevm.d.ts | [ARG] | Trust only configured platform adapters and module locations. Review handle ownership on changes. | e1ab57092837db7c631145715210bad900371ca328eb7b928df4250ca8ab0d3f |
| src/replay/call-frames.vibe | [ARG] | Replay consumes foreign execution data. Bound frame depth and payload sizes at ingestion. | 13daf768838b4fa29b337f0938a2d437b3d8f4f996f7ed0fb5bac8148347710e |
| src/replay/fork-replay.vibe | [TEST] | replay.test.vibe and optional-peers.test.ts exercise lazy hydration and injectable ReplayKeccak. | efa7b6bb676ca3afb85709a43d6bd210ba4a395adb1df85b4efebaec88eb624d |
| src/replay/index.vibe | [ARG] | Replay consumes foreign execution data. Bound frame depth and payload sizes at ingestion. | 34487159ee9a0eb5b3328a4d9bd80965eaa9d95fcfe54d28f00b7e5e015b1e76 |
| src/replay/keccak.ts | [TEST] | optional-peers.test.ts verifies lazy @tevm/voltaire loading and missing-peer failure reporting. | 1e8eed9878d439760c6d17cc92869826ffbcf44bc3d3fe55a67f43670850429a |
| src/replay/op-stack.vibe | [FV] | fee.smt2 checks the valid fee domain. Chain selection and malformed inputs remain caller responsibilities. | 491a6941fc2912dce3bc9aa261c742ab1e1705436d493b37cf306989d5cafd23 |
| src/replay/wasm-call-abi.ts | [ARG] | Replay consumes foreign execution data. Bound frame depth and payload sizes at ingestion. | 8a7695c4c88aa0aa315cdc8f2fc8ba557d13053f1f979f673008e7ad4a80ad58 |
| src/server/http.vibe | [TEST] | http.test.vibe covers JSON-RPC dispatch and opt-in CORS headers. Deploy behind access controls and request size limits. | 2339a52b11b4d2fcbb4ff09d15e5e89a94f9437bc0633bd85632c88b1492f5bf |
| src/server/subscriptions.vibe | [TEST] | Initial and late polling failures retire IDs independently. phase2.test.vibe checks recovery and rpc.test.mjs checks single cancellation and scoped cleanup. polling.test.vibe checks both subscription intervals when the caller provides ambient configuration. | 5cf3f65d246c74b2d39ccf17c2aaaea08343139e77b998d0939c82307d52ea31 |
| src/services/backend.vibe | [ARG] | Review injected configuration and service ownership. Keep state scoped and propagate typed failures. | 7fb61e39f6591a0e3a7fcc4359b38877127f6d821b766d09aba2f61a24b4f582 |
| src/services/abi-function.vibe | [TEST] | scripts/codec.test.mjs checks overload selection, signature matching and ambiguity on both built-in codecs. | aefc81d26c689b89f170a30d9ce5accf7c492d01e17d17221bad99984469e9c8 |
| src/services/codec.vibe | [FUZZ] | Generated unsigned round trips and overflow rejection at every supported width in properties.test.vibe. Static log shapes and typed failures checked in scripts/codec.test.mjs. | 33d404b0221776b2830554973ce45e0d12110dff38d1eabe1951be357f0e7468 |
| src/services/common.vibe | [TEST] | properties.test.vibe checks mining and chain bounds. scripts/rpc.test.mjs checks fork URLs and typed failures through both Common layers. | 498bf7d4fb763293df935aa79e09e2777b8148215975d49b1854dcdb624c7b1d |
| src/services/config.vibe | [ARG] | Review injected configuration and service ownership. Keep state scoped and propagate typed failures. | a251c6442c021e957a1299ff8eb6fb349d0d834adb231a4045c829b81defe266 |
| src/services/evm.vibe | [TEST] | services.test.vibe covers serialized RPC. scripts/rpc.test.mjs checks IDs, typed failures and gap retries without replay. The scope finalizer closes the engine. polling.test.vibe checks watchBlocks at the exact TestClock deadline with and without a per-call override. | fc7627f128ba4736b2230ecb6685f6459e6fb16d084896c31e8d76a1034b965e |
| src/services/nonce.vibe | [ARG] | Nonce reservations must be atomic per account. External writers can invalidate local state. | 2b72ca17e7c29c391ca55057e57b4a10575e07eda16f0c88f77cca617f33876f |
| src/services/permit-window.vibe | [TEST] | One semaphore serializes admission per layer. transport-decorators.test.vibe compares expiry, compaction and backward clock steps with a full scan. | 8ebd9e13605faf427febf5592816630db9dfe1b871da230741cb9255c13ca71e |
| src/services/predeploy.vibe | [ARG] | Review injected configuration and service ownership. Keep state scoped and propagate typed failures. | 48ddf33a4ed073cf4fcf33bab448c5a05835337c2b5f6185dee92c16a4d896f8 |
| src/services/signer.vibe | [ARG] | Keep signing authority inside the injected service and exclude key material from RPC logs. | 1a37994f008a6b915853528f277afe9c8f9c58544d4c6300f013a5cb78df656c |
| src/services/storage.vibe | [ARG] | Ref state is process-local. File paths require caller-controlled storage roots and permissions. | 92d7592b6b14fbcc476b94a2b97dea560a49bf00eeaf3283900211b81d4c6b62 |
| src/services/transport-decorators.vibe | [TEST] | Each generation owns its map. transport-decorators.test.vibe checks stale fills, FIFO eviction and waiting outside the lock. External reorgs still require uncached reads. | f2bb93c37d5a677055d8df3726994a874ad18c0660b5fd1549a9d527c0c93381 |
| src/services/transport.vibe | [FV] | Scope.bridge models the in-process error map only. scripts/rpc.test.mjs checks HTTP envelope validation. Peers control result values. | f2b243b319a0c80e0563556b2c30ee88c59c7ba12a5a6f1a896ebfe08896ba41 |
| src/streams/index.vibe | [TEST] | scripts/rpc.test.mjs checks contiguous backfill, transaction delivery, pinned balances and deduplication. Consumers must interrupt a stream if a height stays unavailable. polling.test.vibe checks the 100 ms defaults and explicitly provided 50 ms reference for block and log streams. | 398b107a15b19cf7fa5c25c3f6e5a8f24a233699830e657f62a19e04887e5c80 |
| src/testing/index.vibe | [ARG] | Memory fixtures are for isolated tests. Never treat their values as durable chain state. | 83e81027422d30743b339976beba0d1bed90450740d992e30abc1f213be74480 |
| src/testing/math.ts | [ARG] | Memory fixtures are for isolated tests. Never treat their values as durable chain state. | 17a2bf5364b9a640c27893e630273adc30953e36ca5b3cadf6af14614a80b199 |
| src/testing/logs.vibe | [TEST] | scripts/memory.test.mjs checks topic positions, hash selection and future range boundaries. Filter validation runs before matching. | 2b862ce7491224b39c91aa3ec1fde1e6478fd3f8e308ff768529e8c4de8ed8e0 |
| src/testing/memory-backend.vibe | [FUZZ] | verify/state.mjs checks cloned balances and snapshot invalidation. scripts/memory.test.mjs covers pending work, invalid batch members, receipt indexes, reset and historical reads. | 124b7cfc85d4f0ea6fd9db1bfe5366f4b1df38132c467a078bbb4676ec9da079 |
| src/testing/transaction-pool.vibe | [FUZZ] | transaction-pool.test.vibe checks value conservation after balance changes. Settlement rechecks the sender before crediting the recipient. | 7c341490c79971690a28255fa1042bbc5e4f7b15e620239aa4f93f0e2a4689cc |
| src/types.vibe | [ARG] | Public declarations and exports define trust boundaries. Type assertions cannot validate wire data. | 082163272ef7b028200e01091936d35c7545c1977ec91c5ef751db962d3e0e3a |
| src/voltaire/index.vibe | [ARG] | scripts/rpc.test.mjs checks reordered batch results. Crypto and codec adapters trust dependency implementations. Never log private key buffers or assume JS zeroization. | d8a898990b158f70948c041cb940fb6ff748581689e4b1919ab94572132cde12 |
| src/voltaire/lean-sphincs.ts | [ARG] | Crypto and codec adapters trust dependency implementations. Never log private key buffers or assume JS zeroization. | e63c1b28dc25650e944e657686e8ca0aa356db9b90e870d42b9e2955ab0ca55d |
| src/voltaire/locate-voltaire-effect.ts | [ARG] | Crypto and codec adapters trust dependency implementations. Never log private key buffers or assume JS zeroization. | 9114622bb622fea66e25e5a4c73c9c9888b44650347d7acfbb80dc8ca38324b8 |
| src/voltaire/native-pq.ts | [ARG] | Crypto and codec adapters trust dependency implementations. Never log private key buffers or assume JS zeroization. | 6eadd8bbe34e6bfeeb40c3a559ee9e6a67fe37c7d2ff588f4da1c64f033a16be |
| src/voltaire/native-voltaire.ts | [ARG] | Crypto and codec adapters trust dependency implementations. Never log private key buffers or assume JS zeroization. | ae2adc4228d4ab3972a47daee08c23cca20a4fbda7c877d13b5fcc912fe79d0d |
| src/voltaire/post-quantum.vibe | [ARG] | Crypto and codec adapters trust dependency implementations. Never log private key buffers or assume JS zeroization. | 2d3aba1735c76e188f4c8e6fdeb1e33291178ca86def5e73c2056a4a93cb16d4 |
| src/platform/close.ts | [TEST] | close.test.ts checks reentry and repeated cleanup of a single handle. | b90f3c27250f7de8438fbc647f48f62a1b11c7717d72494b0894addc776b4138 |
| src/services/response.vibe | [TEST] | scripts/rpc.test.mjs checks malformed replies and all 120 permutations of five mixed outcomes per adapter. | 55d3b98d0149ffd23abb99b8fe9f29c9ea90994e1b5457a07c65cec773f54ccf |
| src/testing/balance-history.vibe | [TEST] | balance-history.test.vibe checks checkpoints against 8,256 full-state observations and verifies branch replacement. | 6dfbf91e0703beb998f9c42a3fcb434a6a1db643f94cde75c620fc2812cbae22 |
