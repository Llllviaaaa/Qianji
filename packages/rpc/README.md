# @qianji/rpc

Shared JSON-RPC service contract (`ctx.rpc`), `RpcError`, `RpcCall`, and `RpcHandler` types so feature and external plugins can self-register their own RPC routes without depending on `@qianji/host`.

It is also the single home of JSON-RPC method parameter validation (`src/params.ts`, ADR 0026): `asObject`, `reqString`, `optString`, `optBool`, `optNumber`, `optCwd`, `reqExistingCwd`, `optScope`, `reqSession`, and `rethrowRpcError`. Every Host plugin, feature package, and bundled plugin imports these instead of parsing `params` by hand; `tests/test-canonical-implementations.test.ts` rejects local copies.
