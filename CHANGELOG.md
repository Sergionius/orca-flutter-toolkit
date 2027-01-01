# Changelog

## 1.11.0

- **Agent verification**: after an agent refresh, the toolkit observes the app and reports waiting, no data, observed state or errors. `flutter-toolkit verify`, `errors`, `screenshot` and `network` are available to agents through the local CLI.
- **Six independent Agent Integration switches**, all on by default: verification after agent refresh, agent screenshots, new error detection, automatic error feedback, Network Inspector for agents and visual Widget Picker feedback. The worker enforces each one.
- **Automatic error feedback**: after a confirmed agent refresh, a short summary of new errors goes to the one terminal and session that initiated it, at most twice per Run. When several participants or no session id is known, errors wait for manual selection in Run output or Logs.
- **Network Inspector for agents**: `flutter-toolkit network` reads the Dart VM HTTP profile as bounded metadata only: up to 50 records and JSON type summaries for up to five small responses. No raw headers, cookies, query values or bodies are returned.
- **Visual Widget Picker feedback**: an Inspector crop with debug outlines and the measured logical size can be sent with the widget request. Parent, stale or unsupported selections fall back to text.
- **Figma Compare** (Run → Tools): compare the running app with a Figma frame side by side, as an overlay or as a pixel difference. The Figma token is stored in Orca's OS-protected store, entered directly below the button. No MCP is required. Updating grants the new `secrets:own` permission.
- Fixed Tools and Agent Integration spacing, and the Agent Integration status now explains what to do next instead of referring to a tab that does not exist.

## 1.10.0

- Pick a widget in a running Flutter Debug app, inspect its parents and open its source file from the Run panel.
- Send a change request or question with widget context to Pi, Codex or Claude Code. Group annotations, preview the Markdown or copy it into any chat.
- Improved Flutter VM Service event handling, source locations and recovery when the app restarts or disconnects.

## 1.9.1

- Fixed Agent Integration reporting Node.js as unavailable when Orca uses its own runtime. The managed CLI now checks `PATH` and common installation directories on macOS and Linux, skips Bun, and uses the verified Node.js executable even when `node` is missing from the shell’s `PATH`.

## 1.9.0

- Added Simplified Chinese to the Flutter panel and log editor. Select 简体中文 in Settings or follow Orca’s `zh-CN` or `zh-Hans` locale automatically.
- Fixed translation fallback for text and placeholders matching inherited JavaScript properties.

## 1.8.1

- **Smart auto-refresh** now applies one Hot Reload or Hot Restart after a terminal agent finishes without an outcome or reports an unconfirmed, interrupted or superseded turn. Hot Restart can reset app state and may apply unfinished changes. Explicit cancellation and failure still skip refresh.
- **Reload only** and **Off** are unchanged. In Reload only, a missing outcome still permits Hot Reload, while an explicit `unknown` result skips both operations.

## 1.8.0

- **Automatic refresh after agent edits**: managed debug sessions watch the Flutter package and apply one confirmed hot reload (or hot restart in Smart mode) when AI agents finish their turn — no VS Code extension, file protocol, MCP server or skill needed. Smart picks reload vs restart from the changed files, batches several agents into a single update, waits out user input, and never resets app state on cancelled, failed or unconfirmed turns — those offer a one-click Restart instead. Choose Off / Reload only / Smart in Settings; observation states and reasons are visible in Run → Tools → Agent Integration. Updating grants the new `agent:read` permission.
- **Agent Integration in Tools**: install, update, check or remove the bundled CLI and managed instruction blocks for `AGENTS.md` and `CLAUDE.md` from one collapsible section — with previews, explicit confirmation, stale-scope protection and byte-exact removal that preserves user content. Existing manual CLI links are detected and never replaced. Automatic refresh works without any of these components.
- **Bundled CLI**: `flutter-toolkit` installs from the plugin into a private `~/.flutter-toolkit/cli` directory with a managed wrapper in `~/.local/bin`, verified in a temporary directory before switching, with rollback on failure, `--version` and `--help` that work without a project, and Node.js/PATH diagnostics.
- **Hardened refresh pipeline**: agents are identified by terminal pane (Orca learns provider session ids mid-turn), applied versions are package-wide snapshots shared by the CLI and automation, file snapshots cover `pubspec`-declared asset roots while skipping nested packages and credential files, unreliable snapshots refuse to refresh, and queued refreshes are revalidated after an earlier operation lands.
- **Removed the file-protocol bridge**: `.dart_tool/pi_flutter_refresh` handling and the `agentRefresh` setting are gone; the local Unix-socket bridge (`status`, `logs`, `reload`, `restart`, `refresh`) remains the single external channel.

## 1.7.0

- **Visible loading**: opening the panel or refreshing no longer looks frozen — the header shows a Loading badge and an “Updating devices…” line while `flutter devices`/`emulators` run, and the device select reads “Loading devices…” until the first listing arrives. The “Select a device to run.” hint waits for it.
- **Run output buttons above the log**: Open Logs, the editor shortcut and clear sit above the output instead of sinking under it.
- **Quieter header**: the resting panel shows no Idle badge next to the title — the status bar keeps reporting “Flutter: Idle”, and the badge returns only when there is something to say (loading, building, cancelling, error or a live session).

## 1.6.0

- **Compact panel**: Run, Build, Tests and Logs share one tab row; Emulators and platforms, DevTools and Tools collapse independently; Pub Get and Clean live at the top of Tools; expanded sections get frames and spacing.
- **Application log history**: one structured shared history per run — up to 2,000 messages or 2 MiB with levels and timestamps. Run output previews the newest 200 entries; Logs shows the whole retained history without manual pagination and clears in one click while new messages keep arriving.
- **Flutter Logs editor**: a full-width custom editor (↗ in Run output and Logs) with live history, pause and follow, search with `Cmd/Ctrl+F` and `Esc`, select-all, level filters, JSON formatting, links, copy and clear. The `.dart_tool` marker file holds only a workspace fingerprint, never log content.
- **Agent diagnostics**: `flutter-toolkit logs` gained `--tail`, `--level`, `--since` and `--follow` with JSON/NDJSON output; `refresh` picks hot reload or restart from the changed files. Local application logs keep HTTP(S) URLs with credentials masked; agent replies replace links with `[link]` and never include native device logs.
- **Listing**: refreshed English README, a new cover and a gallery of six screenshots with captions in the plugin manifest.

## 1.5.0

- **DevTools lifecycle**: reuse one tooling session and Widget Preview for concurrent requests, stop their resources on workspace or package changes, cancel pending startup on disposal, and retain process IDs until exit is confirmed. Reopen tooling after its DTD connection closes without reusing stale Editor callbacks.
- **Run integration**: keep DTD debug sessions and VM registrations in order across Run, Restart, Stop and a new Run; copy the original VM Service URI separately from the DTD URI and preserve line breaks and indentation in VM dump output.
- **Configuration editor**: retain the form and report preview or write errors; ignore delayed responses from an older form, workspace or panel instance.
- **Architecture**: separate application, domain, adapters, contracts and presentation with typed ports and a dependency checker, including negative test fixtures; simplify the composition root. The panel retains its existing public RPC, commands and layout.

## 1.4.1

- **TypeScript**: every `@ts-nocheck` suppression is gone — the whole worker, CLI and ambient declarations are fully typed under strict TypeScript, and tsconfig now enforces `verbatimModuleSyntax` plus `erasableSyntaxOnly`, so syntax the plugin host cannot run (enums, namespaces) and imports that break the erasable runtime fail the build instead of Orca. No behavior changes; tests stay at 130/130.

## 1.4.0

- **TypeScript**: the whole worker and CLI are migrated from plain `.mjs` to typechecked TypeScript (strict, erasable syntax only, loaded by Orca's plugin host natively — no build step, no runtime dependencies). The panel stays host-transpiled TSX. No behavior changes; the same 130 worker tests and the Orca test suite cover the migration, now run via `npm ci` + `npm test` on Node 24.

## 1.3.1

- Fix Flutter SDK discovery when Orca's worker does not inherit the terminal's PATH. An optional SDK root setting takes precedence over `FLUTTER_ROOT`, PATH and common local installs; invalid paths report an actionable error. Preserve FVM pins and pass SDK paths with spaces as a single executable argument for run, build and test.
- Show package names from `pubspec.yaml` instead of relative paths such as `.`. Hide macOS and Web from runnable devices when the package has no matching platform folder, while keeping their "Enable platform" actions; require an explicit supported device selection before Run.
- Remove four redundant new-file template shortcuts and their unused template files. Flutter agent and CLI workflows remain available.

## 1.3.0

- **DevTools**: a read-only widget summary tree of the running app. Load it, expand the top levels, and open a node's source file; nodes outside the workspace keep their location but never open. Bounded to 1200 nodes with an honest truncation mark; the inspector object group is disposed even when parsing fails.
- **Tools**: native errors of the selected emulator can stream live until you stop them (or the device leaves). The worker owns the subprocess, the buffer keeps the newest 500 lines and counts dropped ones, and the same redaction as the on-demand snapshot applies. Device logs are still never sent to an agent.
- **Tools**: read-only SDK facts — Flutter, Dart and DevTools versions with the FVM pin of the project (`.fvmrc` or the legacy config, inherited from a monorepo root). Upgrades are not run for you; Flutter Upgrade and FVM stay terminal commands.

## 1.2.0

- **Build**: local Web, iOS app, macOS, Linux and Windows targets when supported by the host and the project's platform folder, alongside APK, App Bundle and IPA. Recent builds are kept per workspace and package with a verified output directory; selecting a past target does not start a build. Open a verified build folder or start again explicitly with the current configuration.
- **Run & Build**: launch-configuration environment reaches pre-launch tasks; a task that runs longer than 10 minutes is stopped. The panel warns before starting one.
- **Devices**: installed Android system images, an AVD creation command typed but **not run** in a terminal (review it and press Enter yourself), and confirmed GPS presets for a selected live Android emulator or iOS Simulator. No SDK packages are installed by the plugin.
- **Tools**: read-only audit of Flutter ARB localization keys, and an on-demand, bounded snapshot of native errors from the selected emulator. Device logs can include other apps' data; they are not exported to agents, and redaction is not a guarantee of anonymity.

## 1.1.0

- **Tests** tab: the test files of the package; **Run host tests** streams `flutter test --machine` into a tree of files, groups and tests with pass/fail/skip marks, durations, messages and stack traces. Run a test alone from the tree, open its file, rerun what failed. **Collect coverage** shows line coverage per file from a fresh LCOV report. With `integration_test/` files, **Run integration tests** runs them on a device you pick.
- **Packages** view (header icon): direct and dev dependencies as `pub outdated` sees them, with whether `pub upgrade` or only `--major-versions` reaches the latest version, and discontinued, retracted or advisory flags; add, remove and upgrade run `pub` in a terminal.
- The tabs sit on two short rows so the panel fits in Russian as well as English.

## 1.0.0

First release of Flutter Toolkit for Orca, based on [Orca Flutter](https://github.com/TiagoDanin/Orca-Flutter) by Tiago Danin and contributors.

- One managed `flutter run --machine` or `flutter attach --machine` process per local workspace, Git worktree or folder; switching workspaces keeps the other apps running.
- Reload and restart wait for Flutter's confirmation; Stop waits for the process to exit. Managed sessions end when the plugin reloads.
- Automatic detection of Flutter packages, monorepo package selection, devices, emulators and FVM.
- Panel with Run, Build, DevTools and Tools tabs; Problems and Settings in the header; English and Russian.
- Launch configurations from `.vscode/launch.json` and `tasks.json` (`program`, `cwd`, `env`, `toolArgs`, `deviceId`, `flutterMode`, attach, pre-launch tasks), with an editor that shows the file before writing it.
- Local APK, App Bundle and IPA builds with read-only release signing checks.
- Reload or restart on save, choosing restart for structural changes.
- DevTools, the Flutter sidebar, widget preview, VM service toggles and the DevTools extensions of your packages.
- Optional local agent bridge: `flutter-toolkit status | logs | reload | restart | refresh` and the Flutter Agent Refresh protocol, without VS Code.

See [Credits and license](README.md#credits-and-license).
