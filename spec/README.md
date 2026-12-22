# Specs and oracle tests of the rebuild

The app is rebuilt module by module from a spec (the list is issue #287; each module is a child issue). This folder holds
a module's spec, `spec/<module>.md`, and this page, the convention every module follows. Method in one line: the old
code is the oracle; a new implementation is written blind from the spec; the two are compared on the same inputs; a
state-aware generator and mutation testing show the comparison is strong enough.

## The fixed baseline

The old implementation is the tag `oracle-v0` (issue #291 records its commit). It is never moved: a module's tests compare
against that code and nothing newer, not against the previous round's output.

## A module's work, in order

1. **Spec**: `spec/<module>.md`, written from the old code and marked as such. Every rule says whether it is read from the
   source or inferred; an inferred one is marked 「推論」 in the spec and in the code, and becomes a fact or is removed
   once evidence exists.
2. **Blind implementation**: written from the spec only. The implementer sees no old function bodies and no oracle.
3. **Oracle copy**: the old module's code, copied from the tag into the module's tests as a test-only `oracle_v0`, never
   edited. Where it lives:
   - `meter`: under `meter/tests/` (a folder `meter/tests/oracle_v0/`). Not under `meter/src/`: `meter/build.rs` hashes
     `meter/src`, `proto/src` and `proto/proto` into `RULES_VERSION`, so a copy there would change it.
   - `src-tauri`: under `src-tauri/tests/oracle_v0/` (a module the crate does not export is reached by including the
     copied file in the test with `#[path]`).
4. **Diff tests**: new and old get the same input and must give the same output, byte for byte where the output is bytes
   or JSON. Inputs are the fixed ones the module's issue names, and proptest ones. Where the module keeps state, the
   generator is a state machine (operations in a shrinkable order), not a list of independent cases; the ADR for the
   rebuild path found that real recordings alone kill 2 of 7 mutants and a state-aware generator 6 of 7.
5. **Wiring**. Add tests to the appropriate suite and remove the replaced tests in the same pull request.
6. **Mutation testing**. Run any mutation checks locally. Record caught and missed cases and add a test for each real gap.
7. **Differences** between new and old are listed one by one with their evidence. Until a difference is evidenced,
   behaviour stays identical, and a suspicion about the old code goes to an issue of its own.

## Inputs

No captured data and no game data enters this repository (it is public; captures hold other players' data). What exists:

- `mmk-testkit` (`testkit/`), a dev-dependency of `meter` and `src-tauri`, provides builders of the core's events
  (`events`), proptest strategies of sessions (`sessions`), and `core_dll()`.
- The views in `e2e/fixtures` (made-up names), as fixed outputs of a fight's numbers.
- The app handle without a window, `tauri::test::mock_app`, for what is sent through it (`web.rs` already uses it).
- Temporary folders (`tempfile`, a dependency of the app) for the modules that read and write files.

Real captures stay a local check on the maintainer's machine (the `fixture-gen` path, `src-tauri/src/e2e_fixtures.rs`).
It is not part of the gate.

## Seeds

CI sets `PROPTEST_RNG_SEED=1` for the shared Rust tests on Linux. Use the same value to reproduce a run locally.
Extra seeds and mutation tests can be run locally. CI has no daily schedule.

## Tests that need a core

On Windows, point `MMK_CORE_DLL` at a trusted, compatible `mmk_core.dll` to run the tests that use
`mmk_testkit::core_dll()`. That helper returns a path only when the file exists.
The Windows CI job builds the app. It does not download a DLL or run the desktop integration tests.
