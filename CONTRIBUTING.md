# Contributing

Keep the runtime dependency-free. Please include a regression test with behavior changes. Use invented readings and remove any machine, repository or account information from screenshots and issue reports.

## Continuous integration

[CI](https://github.com/moguone/orca-usage-monitor/actions/workflows/ci.yml) runs on pull requests, pushes to main, version tags and manual dispatch. The workflow has read-only repository permissions.

- Run the Node test suite on Node.js 22, 24 and 26.
- Check JavaScript syntax, local documentation links and images, the documented install version and the SSH probe with ShellCheck. Render the synthetic English and Japanese panels in headless Chrome. Verify that identical samples cause no DOM mutations and local updates reuse SVG nodes without changing the SSH or account sections.
- Verify the SHA-256 of the pinned Orca macOS archive before running its plugin checks. When changing the minimum Orca version, review the release URL and checksum in the workflow together.
- Review dependency changes in pull requests and updates to main. Version tags must match `orca-plugin.json`.

CI checks the declared manifest and the grants reported by `orca plugin inspect` against [the access policy](.github/scripts/access-policy.mjs). Only the trusted worker, `settings:own`, the existing panel, the open command and the status item are approved. New preferences are allowed. Explain any access change in the pull request, update the policy only after review and keep the negative tests. These checks cover Orca permissions. Review the worker’s OS access separately.

Dependabot checks GitHub Actions weekly. Keep actions pinned to full commit SHAs and review updates before merging. The workflow does not publish releases or run real SSH or provider checks.

## Local checks

Run from the repository root with Orca 1.4.315 or later.

```sh
orca plugin validate . --json
orca plugin inspect . --json | node .github/scripts/check-repository.mjs --inspect
orca plugin test . --json
orca plugin check . --json
```

With Node.js 22 or newer, run `node --test test/*.test.mjs` and `node .github/scripts/check-repository.mjs` from the root. Stage new documentation assets before running the repository check so Git lists them.

The HTML panel has its own offline preview. Run `node tools/preview.mjs /tmp/monitor-preview.html` with Node.js 22 or newer and a new output filename. Open the file in a browser. Append `#ja` and reload for Japanese. This uses the real panel markup, styles and script with a synthetic bridge. Check both display modes, a narrow sidebar and the absence of missing-value regressions. Use only this preview for documentation images.

Review changes to the subprocess argument list, data filtering, access requests and SSH behavior before loading code into Orca. The tests use synthetic data and make no SSH connections. Only test live measurements with a trusted destination you control.
