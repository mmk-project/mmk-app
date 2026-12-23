# Comparing implementations

Use [testkit](../testkit/src/lib.rs) to give both implementations the same inputs. `events` builds individual events. `sessions` generates stateful sequences that can shrink to a reproducible failure.

## Test inputs

- Capture the expected behavior and distinguish measured rules from assumptions. Pin the reference implementation to a known revision and keep comparison code under the crate's tests.
- [The meter build](../meter/build.rs) computes `RULES_VERSION` from `meter/src`, `proto/src` and `proto/proto`. Even comment changes there can invalidate saved summaries.
- Compare outputs on fixed examples and generated sequences. Use byte equality for serialized output. Investigate each discrepancy and keep a regression test for confirmed differences.
- Use [fictional browser fixtures](../e2e/README.md), `tauri::test::mock_app` and temporary folders for isolated tests. The `fixture-gen` feature is for local use. Keep real recordings and private data out of this repository.

## Reproduce a run

Linux CI uses `PROPTEST_RNG_SEED=1`. Use the same seed locally to reproduce a failure. Extra seeds and mutation tests can run locally.

On Windows, set `MMK_CORE_DLL` to a trusted, compatible `mmk_core.dll`. The `core_dll()` helper returns a path only if the file exists. Tests that require it skip when it is absent. Windows CI builds the desktop app without downloading a DLL or running desktop integration tests.
