# Flutter Toolkit for Orca

Run Flutter apps, inspect widgets, read live logs and build locally in [Orca](https://orca.dev). Each workspace owns its Flutter session, so you can switch branches in separate worktrees without stopping either app. No VS Code or AI account required.

![Flutter Toolkit for Orca — Run. Debug. Inspect. Build.](assets/cover.webp)

[Install](#install) · [First run](#first-run) · [Flutter Logs](#flutter-logs) · [DevTools](#devtools) · [Widget feedback](#widget-feedback-for-ai-agents) · [Build](#local-build) · [Tests](#tests) · [AI agents](#ai-agent-integration) · [Troubleshooting](#troubleshooting)

## Install

You need **Orca 1.4.259+**, a local Flutter project and a working Flutter SDK or FVM setup. Install [Flutter Toolkit from the Orca directory](https://orca.dev/plugins/sergionius/orca-flutter-toolkit), find it under **Settings → Plugins**, or run:

```sh
orca plugin install Sergionius/orca-flutter-toolkit
```

Review the permissions and follow Orca’s approval prompt. The worker runs as your OS user. It can start processes, read project files, run terminal commands and write launch configurations. Only use it in trusted workspaces.

Switching from Orca Flutter? Stop managed apps and builds and unload the old plugin first. The plugins share command names but not settings.

## First run

1. Open a local folder or Git worktree in Orca. Select **Flutter** in the right sidebar.
2. In **Run**, choose a package if the workspace has more than one. Select a configuration, device and mode. To start a simulator or emulator, expand **Emulators and platforms**.
3. Press **Run**. Edit a Dart widget and save it, or press **Reload**. The plugin waits for Flutter to confirm a reload or restart.
4. Open **Logs** to inspect the output, or use **↗** next to the trash button to open the full editor.

![Flutter Toolkit running the Atlas demo on an iPhone simulator with hot reload controls and recent output](docs/media/panel-run.png)

The gallery uses demonstration data. The controls above **Run · Build · Tests · Logs** stay available as you switch tabs. **Attach** connects to an existing app; **Rerun** repeats the last launch. Stop the app before reloading the plugin: the worker owns the process and cannot restore a session after it restarts.

| Where | What you can do |
| --- | --- |
| **Run → Tools** | Get packages or clean the selected project in one click. Expand **Project** for actions across packages, `build_runner`, `gen-l10n` and `dart doc`. |
| **Run → Emulators and platforms** | Pick a device, start an emulator, inspect installed Android images, prepare an AVD creation command or set a GPS preset. Adding a platform can change project files. |
| **Run → Tools → Native logs** | Read or stream native errors from the selected emulator. These may include other apps. They are separate from application logs and never sent to agents. |
| **Header → Packages** | Compare locked and available dependency versions, inspect advisories, add, upgrade or remove packages. Pub commands run in a terminal. |
| **Header → Problems** | Filter `dart analyze` results, open a source file, run Dart Fix or format code. |
| **Header → Settings** | Choose Flutter or FVM, configure save actions, set the interface language and manage local agent access. |

The three expandable Run sections remember their state independently per workspace. Collapsing one does not stop a running operation. Click the device in the status bar to cycle through devices.

## Flutter Logs

**Run output** previews the last 200 messages, up to 400 characters each. **Logs** shows all retained messages in one scrollable list. For large histories, select a row to read the full text. Search and copy use the full messages, not the previews.

![Flutter Logs showing a request, a formatted JSON response and a warning in the editor](docs/media/flutter-logs.webp)

Choose **Open logs in editor** (↗) in either view for live output in the main editor area. Scroll up to stop following, press **↓ Latest** to return to the bottom, or **Pause** while reading. Filter by level, toggle JSON formatting, open HTTP(S) links and copy matching messages with timestamps. The sidebar scrolls manually.

| Editor shortcut | Action |
| --- | --- |
| `Cmd/Ctrl+F` | Focus **Search logs** and select the current query. |
| `Esc` | Clear the search text and return focus to the log. |
| `Cmd/Ctrl+A` | Select the displayed log, or the query when editing it. |

**Clear** immediately clears the shared history, including what the CLI can read. It does not stop the app. A completed run can remain visible in the panel until the run or context changes. Each run keeps up to **2,000 messages or 2 MiB** in memory, whichever comes first. Individual messages are capped at 64 KiB. Oldest entries are evicted first.

Orca requires a file for a custom editor. `.dart_tool/Flutter Logs-*.flutterlogs` stores only a workspace/package fingerprint, never log content. If `flutter clean` removes it, reopen the editor from the sidebar.

Local logs show HTTP(S) addresses with user info and common credential parameters masked. Other sensitive content may remain. Review logs before sharing them.

## DevTools

Expand **Run → DevTools** to open Flutter Inspector, Performance, CPU Profiler, Memory, Network, Logging, App Size, Deep Links, DTD Tools or a package extension. **Widget tree** loads a read-only summary from the running app. Select a node to see its source location and open files inside the workspace.

![DevTools shortcuts and the running app’s widget tree with a source location](docs/media/devtools.webp)

- **Tools → Debug** provides debug paint, repaint rainbow, slow animations, baselines, performance overlay, platform and brightness overrides, screenshots and tree dumps.
- **Flutter: Open Sidebar** opens the Flutter DevTools sidebar beside your work. **Flutter: Start Widget Preview** opens a preview in its own tab.
- DevTools and Preview use embedded browser tabs, not the Flutter Logs editor. The plugin starts the local Dart Tooling Daemon and DevTools server and connects the app’s VM service. These processes stop with the worker.

## Widget feedback for AI agents

Tap a widget in your running app to ask about it or request a change. Flutter Toolkit includes the widget name, its path in the widget tree and the source location when available.

1. Start a **Debug** run with Flutter Inspector available. Below the run controls, press **Select widget for AI agent**, then tap the widget in the app.
2. Check the selection in **Run**. If you tapped a label but want to change the whole button, expand **Widget details and parents** and select the button. Use **Open source** to inspect the file when available.
3. Type your request in **Message to agent**. Choose a Pi, Codex or Claude Code session in this workspace and press **Send to Agent** to send immediately. Or use **Copy for chat** to paste the Markdown into any chat without connecting an agent.

![An ElevatedButton selected in trip_details.dart with a request for Pi to make the Book trip button full width](docs/media/widget-feedback.webp)

**Review or group requests.** Under **Message options**, choose **Change** or **Question** and check **Markdown preview** before sending. To cover several widgets, use **Add annotation** for each one, then choose **Annotation list** instead of **Current draft** under **Copy or send**. Editing an annotation keeps its original widget and source location. After a reload or restart, pick the widget again if its location may have changed.

**If an agent is missing**, open it in the current workspace and press **Refresh agents**. Stay in that workspace while sending, especially on older Orca versions. If the session is busy or can’t be verified, your draft and annotations stay in memory for this Run. Terminal acceptance means the message was delivered, not that the change is complete. See [AI agent integration](#ai-agent-integration) for automatic refresh after edits.

The picker requires Flutter Inspector extensions and doesn’t work in Profile or Release mode. The plugin doesn’t attach screenshots, terminal output, VM Service identifiers or absolute file paths to your message.

## Local build

Stop the running app, select the launch configuration you want and open **Build**. Choose an artifact and press **Start build**. The available targets depend on the host and project: APK, Android App Bundle, IPA, iOS app, Web, macOS, Linux and Windows.

![Build panel with an Android App Bundle selected, signing checks and recent artifacts](docs/media/build.webp)

- Release checks inspect Android and iOS project settings for common signing problems. They do not read key passwords or prove store eligibility.
- Builds use the configuration’s working directory, environment, pre-launch task, target, flavor, Dart defines, build name and number. Device and debugger flags are ignored.
- **Recent builds** is scoped to the workspace and package. Select a past target to prepare another build with the **current** configuration, or open a verified artifact folder. Selecting a result does not run anything.
- Build history excludes raw logs and defines. The plugin does not upload or publish artifacts.

## Tests

**Tests → Run all tests** streams `flutter test --machine` into a tree of files, groups and cases. Select a test to inspect output, open its source or run matching cases in its file. Use **Rerun failed** after a fix.

![Test suite grouped by file and test group with durations and per-file line coverage](docs/media/tests.webp)

When `integration_test/` files are present, choose **Run host tests** or select a device and **Run integration tests**. Enable **Collect coverage** for a fresh LCOV report with line coverage by file.

## AI agent integration

**Run → Tools → Agent Integration** has six switches, all on by default: verification after agent refresh, screenshots, error detection, automatic error feedback, network inspection and visual Widget Picker feedback. Turn off screenshots to prevent capture through these features, including comparison. Images may include personal information. The worker keeps at most 12 temporary PNGs per Run and removes the directory on normal Run exit. Agents receive local paths, not binary terminal input. Disabling detection does not disable the existing `logs` command.

Update the local CLI from Agent Integration, then use these commands inside the package (add `--json` for automation):

- `flutter-toolkit verify` checks the last confirmed refresh. `waiting` means no refresh yet, `no_data` means no usable observations, and `observed` is not proof of correct UI. After Smart refresh, wait for the optional screenshot to finish or request one with `flutter-toolkit screenshot`.
- `flutter-toolkit errors` groups application log errors since refresh, or Run start. In Run output or Logs, select an error and a recipient to send details. After an agent refresh, the worker can send a short alert to the one confirmed initiating terminal/session, at most twice per Run. It does not automatically type raw logs into the terminal. Multiple participants or missing session IDs require manual selection.
- `flutter-toolkit network` reads the Dart VM HTTP profile. Call once, reproduce the request, then call again within 30 seconds. Only supported `dart:io` traffic is visible. Results include up to 50 records and JSON type summaries for up to five small responses with known length. No raw headers, body values or query strings are returned. The VM itself may retain sensitive profiling data. Toolkit restores profiling if it enabled it and does not clear another debugger’s history.

Widget Picker can send an Inspector crop with debug outlines and measured logical size for the latest selection. Parent selections, stale selections or unsupported extensions fall back to text.

### Figma Compare

Open **Run → Tools → Figma Compare**. Grant `secrets:own` when approving the plugin. If no token is saved, paste a Figma personal access token with file content read access directly below the button and click **Save and open comparison**. Orca stores it in the OS-protected store. The comparison opens alongside your files in the main editor. Start a local Run, paste a frame URL and click **Compare**. Save replaces the token; Delete removes it. No MCP or plaintext fallback is used. Only the Figma API receives the token. The `.dart_tool` editor marker contains no credentials or images.

Switch between side-by-side, adjustable overlay and pixel difference. The device image scales to the exported width without stretching; height differences are padded. Text rendering, status bars and animation can affect the exact pixel count. The editor recaptures after a confirmed refresh while open. Send shares local paths and the difference count with a chosen agent. Inspector size is shown when available; the editor does not infer a matching Figma layer, font or corner radius.

Flutter Toolkit observes Orca agent status events and can refresh the matching **debug** Run after an agent finishes. This works without the CLI, instruction files or Agent Bridge. Enable `agent:read` when Orca asks for permission, start Run, then ask Pi, Codex or Claude Code to edit the app. In **Run → Tools → Agent Integration**, use **Set up agent integration** to preview and explicitly apply the optional CLI and `AGENTS.md`/`CLAUDE.md` changes.

### Automatic refresh modes

- **Smart** (default) batches a completed agent cycle and automatically applies one operation — Hot Reload or Hot Restart — chosen from the changed package files. No manual confirmation is required, including when the agent finishes without an outcome or with an unconfirmed result: Orca reports interruptions and superseded work as `unknown`.
- **Reload only** never restarts automatically. Changes that need a restart remain a manual action, and unconfirmed completions do not trigger an operation.
- **Off** disables observation and automatic operations; manual Run controls still work.

Hot Restart restarts the Dart isolate and can reset in-memory application state. When Smart applies an unconfirmed or unfinished batch of changes and the code does not compile, the error is reported once without infinite retries. Standard automation requires no CLI, agent instructions or Agent Bridge — only the `agent:read` permission and a running debug session.

Automatic refresh is different from **Hot Reload on Save**: save handling is for an explicit editor save, while agent refresh waits for Orca agent completion. **Agent Bridge** is the local Unix-socket transport for external clients. The diagnostic **CLI** uses that bridge to read status/logs and request an explicitly confirmed refresh; it is not required for automatic refresh.

The complete first-run path is simply: install the plugin, approve the required Orca permissions, select a Flutter package, press Run, choose a mode in Settings if needed, and let the agent edit. No VS Code extension, MCP server, skill or manual file protocol is needed. A new agent session may be required after changing instruction files.

### Manage the integration in Tools

The Agent Integration section reports the automation, event permission, Agent Bridge, CLI, `AGENTS.md` and `CLAUDE.md` states. **Check integration** refreshes diagnostics. **Set up**, **Update** and **Remove integration** preview or manage only the selected components; project files are written only after the preview is confirmed. CLI changes affect this computer, while instruction changes affect the project and may appear in Git.

![Flutter Toolkit CLI showing session status, filtered errors and recent log messages](docs/media/agents.webp)

The bundled CLI is installed from the trusted plugin worker into a private managed directory. If you prefer a manual installation, use a checkout and a symlink:

```sh
git clone https://github.com/Sergionius/orca-flutter-toolkit.git
cd orca-flutter-toolkit
mkdir -p ~/.local/bin
ln -s "$PWD/bin/flutter-toolkit.ts" ~/.local/bin/flutter-toolkit
```

This manual link is never overwritten by the plugin. Node.js with native TypeScript support is required; if `~/.local/bin` is not on `PATH`, run the displayed absolute command or add it to your shell configuration yourself.

### Agent workflow and limits

Use `flutter-toolkit status --json` first and `--project /path/to/package` for a monorepo. With automatic refresh enabled, do not send a duplicate refresh. With it disabled, send one `flutter-toolkit refresh` containing all relevant paths. Never start a second `flutter run` or stop the app unless asked. Multiple agents in one workspace are batched until all participants finish; a missing debug session leaves a manual diagnostic instead of selecting another workspace. Waiting agents hold the shared cycle; explicit cancellation or an agent error cancels it and triggers no refresh. In Smart, a terminal completion without an outcome, an unconfirmed completion and an interrupted or superseded run are accepted automatically: the plugin may apply the unfinished changes as they stand, and a compile error is reported without an infinite retry. In Reload only, a terminal `done` without an outcome can still trigger Hot Reload, but changes that require Hot Restart stay manual. An explicit `unknown` result skips both operations in this mode. Native changes require a new Run; fix the code and run the next confirmed refresh.

The Unix-socket bridge is supported on macOS and Linux. The panel and automatic refresh can remain useful on other platforms when Orca and Flutter provide compatible APIs, but socket CLI features may be unavailable. The CLI needs a live session. Local processes running as your user can access the bridge while it is enabled; logs can contain sensitive data.

### Manual instruction block

Users who manage project instructions themselves can copy this block into `AGENTS.md` (or `CLAUDE.md` for Claude Code):

```md
## Flutter Toolkit agent integration

This project may be running through Orca. Work on the existing application and do not start a second `flutter run`.
Before claiming that the app changed, check `flutter-toolkit status --json` and wait for a confirmed operation result.
Use `--project` for a specific package. Do not stop the application unless the user asks.
If automatic refresh is active, do not send a duplicate refresh. If it is disabled, send one refresh with all relevant paths.
Never use restart to bypass Reload only mode. Read limited logs because they may be sensitive.
If the CLI, socket or running application is unavailable, report the limitation. Native changes require a new Run.
```

The previous VS Code file bridge is not restored. Existing projects should remove obsolete bridge-specific setup themselves; the supported external channel is the Flutter Toolkit Agent Bridge.

<details>
<summary>CLI options</summary>

```sh
flutter-toolkit status --json
flutter-toolkit logs --since 5m --level error --tail 50
flutter-toolkit logs --follow
flutter-toolkit reload
flutter-toolkit restart
flutter-toolkit refresh lib/widgets/header.dart lib/models/user.dart --json
```

`refresh` accepts paths relative to the current package or `--project`, skips unrelated files and reports confirmed results. It does not run `pub get`, regenerate code or replace a native rebuild. Exit codes are `0` for success or skip, `2` for usage, `3` for no session and `6` for failure.

</details>

## Configuration

### Flutter SDK and FVM

In `auto` mode, a `.fvmrc` or legacy `.fvm/fvm_config.json` in the project or a parent directory selects `fvm flutter` and `fvm dart`. Otherwise the plugin checks `flutterSdkPath`, `FLUTTER_ROOT`, `PATH` and conventional SDK locations. **Run → Tools → SDK info** shows SDK versions and the FVM pin.

### Launch configurations

The selected package’s `.vscode/launch.json` and `.vscode/tasks.json` work without VS Code. **Configuration** lists `dart` and `flutter` entries. The default runs `flutter run --machine` with the selected device and mode. Selections are stored per workspace and resolved again on launch.

Use **+** to add a profile or the pencil to edit, duplicate or remove one. **Show changes** previews the entire file before **Write file**. The editor refuses to overwrite a file changed on disk. It preserves unknown fields and other entries, but rewriting removes comments and trailing commas. `env` values are plain text: keep secrets out of shared configuration files.

<details>
<summary>Supported fields and pre-launch tasks</summary>

- `program`, `cwd` inside the workspace, `args`, `toolArgs`, `env`, `deviceId`, `flutterMode`, `request: attach` and string task arguments. Explicit target and device flags take precedence over configuration fields, then the panel device. Profile and Release commands override `flutterMode`.
- `${workspaceFolder}`, `${workspaceRoot}` and `${workspaceFolderBasename}` expand in paths, arguments and environment values. VS Code commands, inputs and task dependency graphs are not implemented.
- `preLaunchTask` matches a task `label`. A task without `command` is skipped. The task runs in its own shell with a 10-minute timeout. A nonzero exit cancels launch. Review project scripts before running or building.
- Arguments and environment variables go directly to the Flutter process. Invalid configuration files surface a parse error rather than falling back to a plain run.

</details>

### Settings and shortcuts

Open the gear in the Flutter header or use Orca’s plugin settings. The panel supports English, Russian and Simplified Chinese. Traditional Chinese is not supported.

`panelLanguage` accepts `auto`, `en`, `ru` and `zh-CN`. In `auto`, the panel follows the Orca interface locale: Russian locales select Russian, Simplified Chinese locales such as `zh-CN` and `zh-Hans` select Simplified Chinese, and other locales use English. Choose `en`, `ru` or `zh-CN` to force a language regardless of the Orca locale. Changes apply immediately without restarting the plugin.

| Setting | Default | Effect |
| --- | --- | --- |
| `agentAutoRefresh` | smart | Apply changes automatically after agent edits in the matching debug Run. `smart` picks Hot Reload or Hot Restart, `reload` never restarts, `off` disables automation. |
| `agentBridge` | on | Expose the local session to clients running as your user. Applies on next launch. |
| `hotReloadOnSave` | on | Reload or restart on explicit Dart saves inside the matching debug app. Autosave is excluded. |
| `formatOnSave` | off | Run `dart format` before an explicit save. |
| `sdkMode` | auto | `auto` follows the FVM pin; `fvm` forces FVM; `flutter` uses the SDK directly. |
| `flutterSdkPath` | empty | SDK root containing `bin/flutter`, not the executable. Ignored in FVM mode. |
| `panelLanguage` | auto | Follow the Orca interface language or force `en`, `ru` or `zh-CN`; changes apply immediately without restarting the plugin. |

Type `Flutter` in the command palette. Use **Cmd** on macOS and **Ctrl** elsewhere with **Shift** and one of these keys: **X** Run, **L** Hot Reload, **K** Hot Restart, **S** Doctor, **U** Run Tests, **P** Create Project.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No project or device list | Open a local workspace with a Flutter SDK dependency in `pubspec.yaml`. Click **Check again** after creating the project. Discovery checks up to 500 directories, four levels deep, skipping hidden, generated and symlinked directories. |
| Flutter works in a terminal but not in Orca | Set `flutterSdkPath` to the SDK root or make FVM available to the worker. Run **Flutter: Run Flutter Doctor**. |
| Run is disabled | Select a device or start one under **Emulators and platforms**. Check for an active session or build. |
| CLI reports no session | Confirm the package root, enable `agentBridge`, then start a fresh Run. A completed run has no socket. |
| DevTools does not open | Use a local workspace and check the `orca` CLI. The plugin looks for `ORCA_CLI`, the macOS app bundle and `orca` on `PATH`. |
| App stops when editing plugin files | A development folder reloads the worker on file changes. Use an installed copy when testing an app. |

### Platform support and limits

Managed sessions, device discovery, FVM and DevTools require a local workspace, not SSH. The plugin provides Dart syntax highlighting, not a language server. Editor breakpoints, stepping, completions, hover, quick fixes, cursor-based commands, inline snippets and the Flutter Property Editor are not provided. Use DevTools for debugging. Create new files directly or through an agent.

Tested on macOS with multiple managed sessions, iOS Simulator, an Android emulator and a physical iPhone, confirmed reload and restart, local APK, App Bundle and Web builds, and emulator GPS. Windows and Linux builds, Windows `.bat` launchers, signed IPA export and a successful macOS build have not been verified. A macOS debug build encountered a deployment-target conflict in the test project.

## Development

From the repository root, install dependencies and run the checks:

```sh
npm ci
npm run typecheck
npm run check:architecture
npm run test:architecture
npm test
orca plugin check .
orca plugin validate .
orca plugin test .
```

`npm test` runs the worker suite without Orca. `orca plugin test .` also exercises the components panel. Tests include real Dart formatting, Flutter CLI output parsers and consistency checks for the manifest, worker and panel. `npm run typecheck:worker` and `npm run typecheck:panel` can run separately. Local `.orca/types/` declarations take precedence over the vendored Orca MIT types in `types/`.

Use `orca plugin dev load .` for local plugin development. Review the approval fingerprint Orca prints. Stop managed apps before changing plugin code. To leave development mode, run `orca plugin dev unload .`.

The worker entry point is `main.ts`, assembled in `src/composition.ts`. `src/panel.tsx` and `src/panel.check.ts` define the panel and its check scenarios. `bin/flutter-toolkit.ts` is the CLI. `scripts/check-architecture.mjs` enforces import boundaries between serializable contracts, pure domain code, application services, adapters and presentation. `orca plugin release-entry .` checks the committed install tree without publishing it.

## Credits and license

Flutter Toolkit is independently maintained by [Sergionius](https://github.com/Sergionius). It is based on [Orca Flutter by Tiago Danin and contributors](https://github.com/TiagoDanin/Orca-Flutter), with the original history and [MIT license](LICENSE) preserved.

- Dart grammar: [dart-lang/dart-syntax-highlight](https://github.com/dart-lang/dart-syntax-highlight), [BSD-3-Clause](syntaxes/dart-LICENSE.txt).

Flutter is a trademark of Google LLC. This community plugin is not affiliated with or endorsed by Google or Orca.
