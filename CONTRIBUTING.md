# Contributing

Keep the runtime dependency-free. Please include a regression test with behavior changes. Use invented readings and remove any machine, repository or account information from screenshots and issue reports.

## Local checks

Run from the repository root with Orca 1.4.315 or later.

```sh
orca plugin validate . --json
orca plugin inspect . --json
orca plugin test . --json
orca plugin check . --json
```

The HTML panel has its own offline preview. Run `node tools/preview.mjs /tmp/monitor-preview.html` with Node.js 22 or newer and a new output filename. Open the file in a browser. Append `#ja` and reload for Japanese. This uses the real panel markup, styles and script with a synthetic bridge. Check both display modes, a narrow sidebar and the absence of missing-value regressions. Use only this preview for documentation images.

Review changes to the subprocess argument list, data filtering, access requests and SSH behavior before loading code into Orca. The tests use synthetic data and make no SSH connections. Only test live measurements with a trusted destination you control.
