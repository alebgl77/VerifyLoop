# What Does a Second Check Add?

**Alexandre Beguel · 17 December 2026 · Frozen V4**

[Read the paper](VerifyLoop-V4.pdf) · [Download the replication package](VerifyLoop-V4-Replication.zip) · [SHA-256 digests](SHA256SUMS)

Two test suites each caught 21 of 24 deliberately introduced fault types. Together they caught 22. In a separate study of historical fixes, five of fifteen eligible pairs remained distinguishable on compatible inputs absent from the extracted fix-time tests.

## Scope of this version

V4 counts only anchors recovered by its extraction rules. In particular, the original JavaScript extractor skips assertions that pass a locally defined options object. It missed three [normalize-url assertions](https://github.com/sindresorhus/normalize-url/blob/ef8df19efb52c353f539ec899e2a5f989d3c6726/test.js#L244-L252). A zero in column A of Appendix C means no anchor was extracted. It does not establish that the repository contained none. These files preserve the V4 calculation unchanged.

## Check the archived data

Download the ZIP and SHA256SUMS to one directory. On Linux with Python 3.12 or 3.13, run the following. This step uses the saved observations and requires no network after download.

```sh
grep 'Replication.zip$' SHA256SUMS | sha256sum -c -
unzip VerifyLoop-V4-Replication.zip -d verifyloop-v4
cd verifyloop-v4
bash check.sh
```

The check regenerates summaries and verifies the archive's file digests. The SQL calculations share the same observations. To rerun the experiments, follow the three sets of instructions inside the ZIP. Run the Appendix A commands from the controlled directory. The pinned project revision for those commands is [94e6f96](https://github.com/alebgl77/VerifyLoop/tree/94e6f9667f0bb8df184eec738f603f8b2d24a14b). Inspect third-party inputs and run the pinned modules in an isolated environment without network access or credentials.

The archive includes the TeX source, vector figures and observations. It excludes third-party implementations. This is an exploratory research artifact. The simulated hook trials measure enforcement of supplied tests. They do not measure autonomous repair.
