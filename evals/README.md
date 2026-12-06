# Hook evaluations

Run `node benchmark.mjs --list` from the repository root. Use `node benchmark.mjs --case failure-cycle` to replay one case.

- [scenarios.json](scenarios.json) defines actions, expected decisions and check counts.
- [runner.mjs](runner.mjs) validates the catalog and executes the real hook in temporary Git repositories.
- [Benchmark guide](../docs/BENCHMARK.md) explains how to add a regression and interpret the results.

The installed hook runs independently of this directory.
