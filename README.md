# Usage Monitor for Orca

[日本語](README.ja.md) · [Releases](https://github.com/moguone/orca-usage-monitor/releases) · [Contributing](CONTRIBUTING.md)

**See how busy the Mac running your workspace is, and how much Codex and Claude Code usage you have left.** Click the CPU and RAM readout in Orca’s status bar for the right sidebar.

<img src="docs/images/panel-en.png" width="320" alt="Usage Monitor with CPU and memory charts, Codex credits and free resets, Claude weekly and Fable limits and monthly spend">

*The actual panel rendered with sample values. English and Japanese follow Orca’s language.*

## Install

Requires macOS and [Orca desktop](https://orca.dev/) 1.4.315 or newer in `/Applications/Orca.app`. No package install, build or separate account sign-in.

1. In **Settings → Plugins → Add plugin → From a Git URL**, paste `https://github.com/moguone/orca-usage-monitor`. You can append `#` and a reviewed 40-character commit SHA to stay on that exact revision.
2. Check the source, commit and permissions, then install and enable the plugin. See [Orca’s installation guide](https://orca.dev/docs/plugins/overview).
3. Click **CPU … RAM …** on the right of the status bar, or select **Usage Monitor** in the right sidebar. Give the first CPU sample a few seconds. Set **Local Mac label** in plugin settings to distinguish machines.

The CLI also accepts `orca plugin install moguone/orca-usage-monitor@v0.1.3`. Review its permission prompt before approving. Keep one enabled copy per Mac so the button can identify its panel.

## What the numbers mean

- Local CPU uses the difference between per-core counters every three seconds. The graph keeps one minute in memory. RAM estimates anonymous, wired and compressed pages minus purgeable pages from `vm_stat`. Swap comes from `sysctl`. These figures can differ from Activity Monitor.
- The panel opens in **Used** mode. Select **Left** to see remaining percentages and bars. Windows and balances appear when Orca reports them. Check each row’s reset time and the last successful reading. Codex can show credits and free resets with the next expiry. Claude can show the separate weekly Fable limit and monthly extra usage.
- **Usage on this Mac** refers to the viewing Mac’s active accounts. These can differ from accounts on the paired computer. A terminal can still be using a different account. Multiple sessions on the same account share a quota. The plugin cannot spend credits or redeem resets.
- While the panel is open, account reads are cached for five minutes. Refresh retries after a 15-second cooldown. Orca controls when it queries providers. An old reading is marked after 30 minutes or on provider error. An elapsed window shows a dash until updated. Missing data never implies zero.

## Paired Macs

The monitor follows the focused workspace through Orca’s host ID. Use the header picker to select a machine manually. In **Auto**, if the workspace host is unknown and exactly one paired server is registered, the panel previews it with a warning and a **?** in the bar. Select its name to explicitly monitor that machine. Plain SSH is unsupported. A paired Orca server can supply memory and **one-minute load average** through Orca diagnostics. The basic view refreshes about every 30 seconds. Load measures runnable work and has no percentage unit. When macOS reports memory through `memory_pressure`, the panel shows estimated available capacity. This is distinct from free physical RAM.

With Git installs on both Macs, the basic view combines paired-host metrics above and **Usage on this Mac** below. The latter reads the viewing Mac because `orca account list` does not support remote queries.

For measured CPU, swap and quotas on another Mac, the current Orca CLI supports direct plugin requests only to **development folders**. On the monitored Mac, check out a reviewed revision in a dedicated directory, load the folder via **Settings → Plugins → Development folders**, review access, then enable **Share metrics with paired clients**. Keep the viewing Mac on the normal Git install. The remote feature is experimental.

Sharing is off by default. Enabling it allows paired clients to request this Mac’s metrics and, when **Read Codex and Claude usage** is enabled, its usage numbers including balances and timestamps. Enable it only with trusted peers. Development folders reload local edits, so keep the directory protected and use a reviewed checkout. A missing or disabled peer falls back to the basic view.

## Access and privacy

Orca grants a **trusted worker** your OS user’s permissions. Review [the worker](worker.mjs), [data sources](lib/sources.mjs) and [field selection](lib/usage.mjs). The two Orca capabilities read workspace metadata and manage plugin settings. No third-party packages, analytics or plugin-operated network service.

When Orca reports no Codex reading for the system account, the worker can query the installed [Codex CLI](https://developers.openai.com/codex/app-server/) with `account/rateLimits/read` over stdio. The panel labels this source. This uses the CLI’s default home, which can differ from a terminal with custom settings. It never runs a model turn. The [probe](lib/codex.mjs) checks fixed executable locations, times out after 15 seconds and closes its own process group. It skips managed accounts. Only enable usage if you trust the installed CLI.

The worker runs fixed macOS commands and the bundled Orca CLI. It reads `orca account list --json` locally. Orca may refresh stale provider readings using your existing sign-ins. CLI responses can contain account and workspace details. The worker selects display fields in memory and does not log or store the raw output, read credential files or scan conversations. Turn off usage in plugin settings for machine metrics only. Paired requests use Orca’s existing connection.

## License

[MIT](LICENSE). Independent project. Orca, Codex and Claude Code belong to their respective owners.
