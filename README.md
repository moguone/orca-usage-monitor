# Usage Monitor for Orca

[![CI](https://github.com/moguone/orca-usage-monitor/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/moguone/orca-usage-monitor/actions/workflows/ci.yml)

[日本語](README.ja.md) · [Releases](https://github.com/moguone/orca-usage-monitor/releases) · [Contributing](CONTRIBUTING.md)

**Watch this Mac’s CPU, memory and disk usage alongside Codex and Claude Code usage.** Click the CPU and RAM readout in Orca’s status bar to open the panel. Add one SSH host to compare both machines without switching views.

<img src="docs/images/panel-en.png" width="320" alt="CPU, memory pressure and disk usage on two machines, plus local Codex and Claude Code usage">

*Sample data. Local Mac stays at the top. The optional SSH host appears below it. Account usage always comes from the Mac running this panel.*

## Install

Requires macOS and [Orca desktop](https://orca.dev/) 1.4.315 or newer in `/Applications/Orca.app`. No build or npm install is needed. You can monitor the Mac without signing in to a coding agent. Usage requires a supported sign-in on this Mac. The panel follows Orca’s language (English or Japanese).

1. In **Settings → Plugins → Add plugin → From a Git URL**, paste `https://github.com/moguone/orca-usage-monitor`. You can append `#` and a reviewed 40-character commit SHA to stay on that exact revision.
2. Check the source, commit and permissions, then install and enable the plugin. See [Orca’s installation guide](https://orca.dev/docs/plugins/overview).
3. Click **CPU … RAM …** on the right of the status bar, or select **Usage Monitor** in the right sidebar. Give the first CPU sample a few seconds. Set **Local Mac label** in plugin settings to distinguish machines.

The CLI also accepts `orca plugin install moguone/orca-usage-monitor@v0.3.3`. Review its permission prompt before approving. Keep one enabled copy per Mac so the button can identify its panel.

## Choose what to show

Open **View** in the panel header. All six items are on by default. Orca saves changes on this Mac and applies the same choices to both machines.

<img src="docs/images/view-en.png" width="400" alt="View menu with checkboxes for CPU, memory, swap, memory pressure, disk usage and AI usage">

- CPU and memory also control the status bar. If you hide both, reopen **Usage Monitor** from the right sidebar.
- Hiding machine metrics keeps sampling active. Choose **Disconnect** to stop SSH checks.
- Turning off **AI usage** hides the account section, cancels the plugin’s active CLI check and clears its in-memory usage cache. Turning it back on starts a fresh check. Orca’s own cache and requests already sent to a provider are outside the plugin’s control.

## What the numbers mean

- The panel samples local CPU and memory about every three seconds and keeps one minute of history. Once panel updates stop, the worker switches to a 15-second interval for the status bar. Reopening the panel restores the faster interval. CPU uses the difference between per-core counters. RAM estimates anonymous, wired and compressed pages minus purgeable pages from `vm_stat`. Swap comes from `sysctl`. These figures can differ from Activity Monitor.
- On macOS the pressure dot and label show the system’s **Normal**, **Warning** or **Critical** level. The [kernel exports these levels](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/kern/kern_memorystatus_notify.c) independently of the RAM percentage. Linux hosts with [PSI](https://docs.kernel.org/accounting/psi.html) show the 10-second average of time with at least one task stalled for memory.
- **Disk usage** shows used space / total capacity. The used amount is the total minus space available to the current user, so it includes any reserved space. It covers the data volume on macOS (falling back to `/`) and `/` on Linux. Local disk checks run about every 30 seconds. Missing readings show a dash.
### Account usage

**Usage on this Mac** opens in **Used** mode. Select **Left** to see remaining percentages. The numbers apply to the active account for each service on this Mac. An existing terminal may still use a different account.

| Reading | What to look for |
| --- | --- |
| Codex | Five-hour and weekly windows when reported, credit balance, and available free resets with the next expiry. |
| Claude Code | Five-hour and weekly windows, a separate Fable weekly limit when available, and monthly extra usage against its spending limit. |
| Reset times | Each window shows a countdown and a local date and time when known. A free reset has its own expiry. The panel cannot redeem resets. |

Only reported windows appear. A dash or **Usage unavailable** means there is no current reading. An expired window waits for a fresh reading. **Previous reading** marks a value older than 30 minutes or a provider error with a prior timestamp.

The panel updates quota rows when a reading or mode changes, or when a countdown, expiry or stale indicator needs to change. It reuses successful account checks for five minutes. Use the refresh button to check again after a 15-second cooldown. Orca controls when it contacts providers, so the **Updated** time can stay the same.

## Monitor an SSH host

The default is **This Mac only**. SSH is optional. The destination needs a working SSH server and ordinary system tools on macOS or Linux. No plugin, agent or Orca install is required there.

1. Pick a machine you trust. First check that `ssh build-mac` works from the Mac running Orca. Substitute your own host name or OpenSSH alias throughout. Verify its host key before connecting. Configure the user, port, key or jump host in your normal OpenSSH settings.
2. Click **SSH** in the panel. Enter one or more aliases separated by commas and click **Save**. The same field is available in plugin settings. Saving does not start a connection.
3. Select one saved name to start monitoring. The panel and status bar keep showing this Mac alongside the selected host. Choose **Disconnect** or **This Mac only** to stop. The saved names remain after a restart, but the worker starts with local monitoring only.

<img src="docs/images/ssh-en.png" width="400" alt="SSH menu with build-mac selected, lab available and a This Mac only button">

Save up to 12 names, each 1–128 characters, with a 512-character limit for the whole field. Start with a letter or digit and use only ASCII letters, digits, dots, underscores and hyphens. Remove a name and save to forget it. Use an alias for a custom port, user, or IPv6 address. Never enter a password or key. The plugin does not infer destinations from Orca workspaces, paired devices, or SSH files.

The next check starts about 10 seconds after the previous one finishes, or about 30 seconds later when the panel is closed. Only one SSH check runs at a time. If a check fails, SSH readings clear and polling stops. Local readings continue. Check that you can connect in Terminal without an interactive prompt and verify the host key, then click refresh.

The [fixed read-only script](lib/ssh.mjs) runs via system OpenSSH and `/bin/sh`. On macOS it uses a one-second CPU sample from `top`, the same memory formula as local, and `sysctl` for swap. Linux uses CPU deltas from `/proc/stat`, memory and swap from `/proc/meminfo`, and memory stalls from `/proc/pressure/memory` when available. Both read available disk blocks with `df -Pk`. Only machine statistics come back. The plugin does not submit provider requests on the SSH host.

## Access and privacy

Orca grants a **trusted worker** your OS user’s permissions. Review [the worker](worker.mjs), [data sources](lib/sources.mjs) and [field selection](lib/usage.mjs). Its only declared Orca capability manages the plugin’s own settings, including saved aliases. The worker has no workspace subscription. OpenSSH uses your existing SSH configuration, so choose only trusted aliases. It runs in batch mode with strict host key checking and disables agent, X11 and port forwarding. No third-party packages, analytics or plugin-operated network service.

When Orca reports no Codex reading for the system account, the worker can query the installed [Codex CLI](https://developers.openai.com/codex/app-server/) with `account/rateLimits/read` over stdio. The panel labels this source. This uses the CLI’s default home, which can differ from a terminal with custom settings. It never runs a model turn. The [probe](lib/codex.mjs) checks fixed executable locations, times out after 15 seconds and closes its own process group. It skips managed accounts. Only enable usage if you trust the installed CLI.

The worker runs fixed macOS commands and the bundled Orca CLI. It reads `orca account list --json` locally. Orca may refresh stale provider readings using your existing sign-ins. CLI responses can contain account details. The worker selects display fields in memory and does not log or store the raw output, read credential files or scan conversations. Turn off usage in plugin settings for machine metrics only.

## License

[MIT](LICENSE). Independent project. Orca, Codex and Claude Code belong to their respective owners.
