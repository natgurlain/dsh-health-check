<div align="center">

<img src="icon.svg" width="96" alt="">

# dsh-health-check

**One page for DeepSeek Harness that shows what works, what doesn't, and how to fix it.**<br>
Model servers, plugins, SSH hosts, the browser, and what asked for approval or was refused in the last day.

[![npm](https://img.shields.io/npm/v/%40natgurlain%2Fdsh-health-check?label=npm)](https://www.npmjs.com/package/@natgurlain/dsh-health-check)
[![CI](https://github.com/natgurlain/dsh-health-check/actions/workflows/ci.yml/badge.svg)](https://github.com/natgurlain/dsh-health-check/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![DSH](https://img.shields.io/badge/DSH-0.2.3--alpha.4-success)

[Quick start](#quick-start) · [What it shows](#what-it-shows) · [What it cannot know](#what-it-cannot-know) · [What it contacts and reads](#what-it-contacts-and-reads) · [Development](#development)

</div>

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/health-dark.png">
    <img src="docs/health-light.png" width="720" alt="The Health page in DSH settings: a model server that answers, one that is down, one that refuses its API key, and a plugin that failed to load, each with how to fix it">
  </picture>
  <br><sub>Settings → Health (sample data)</sub>
</p>

## Why

- **You see it before you run into it.** A model server that is down, or a plugin that failed to load, otherwise shows up in the middle of your work, or only in a terminal you never opened.
- **Every problem says what to do.** One plain sentence, and the original error text one click away.
- **It says so when it can't tell.** Nothing on the page is a guess.
- **It only reads.** It changes nothing, and contacts only the model servers you already set up.

## Quick start

You need DSH 0.2.3-alpha.4 or later. In the DeepSeek Harness app, open **Plugins → Add plugin**, enter `@natgurlain/dsh-health-check` and install. For `dsh web`:

```sh
dsh plugin --profile web add @natgurlain/dsh-health-check
```

Restart DSH, then open **Settings → Health**.

<details>
<summary><b>Install from a checkout</b></summary>

You need Node.js 24.9+ and pnpm.

```sh
git clone https://github.com/natgurlain/dsh-health-check.git && cd dsh-health-check
pnpm install && pnpm run build
dsh plugin --profile web add -w "@natgurlain/dsh-health-check@link:$PWD"
```

For the desktop app's own profile, run the same `plugin` command with the CLI bundled in the app (`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` on macOS) and `--profile desktop`.

</details>

## What it shows

| | |
|---|---|
| **Models** | Whether each provider's server answers, how fast, how many models it lists, and whether it accepts your API key, when its list needs one. It asks for the list of models, which is free, never for a reply. |
| **Plugins** | Each plugin you added: its version, and whether it loaded, failed, waits for something or is turned off, with the error text. Plugins DSH skipped because of their version say which version they need. The parts that come with DSH are counted, and listed only when one has a problem. |
| **SSH hosts** | With [dsh-remote](https://github.com/natgurlain/dsh-remote): whether each host is connected, its DSH version, and problems with keeping its plugins in step. |
| **Browser** | With [dsh-browser-agent](https://github.com/natgurlain/dsh-browser-agent): whether your browser is connected (from 0.4.2), whether the installed extension is the one that came with the plugin, and when a browser last answered. |
| **Approval cards and refused tools** | Those of the last 24 hours, by what caused them, with the latest of each and how you answered. |

Sections about plugins you don't have are not shown. The page is in English and Chinese. While it is open it checks again every minute; **Check again** does it now.

## What it cannot know

- **Which plugin asked, for every card.** DSH's log records a card's tool and reason, not the plugin behind it. DSH's Auto review, sandbox and Timeline and dsh-browser-agent use fixed wording, so theirs are recognized. Any other card is listed as *Unknown*, with its text.
- **Refusals by other plugins.** When another plugin refuses a tool, the log holds only an error text, the same as when a tool fails by itself. Those are not listed.
- **Why a plugin failed, sometimes.** DSH writes a load error to its log once and keeps the last 1000 lines. The page finds the error that names the plugin or a file in its folder. If there is none, it says so; `dsh web` in a terminal prints it at start.
- **Whether a page a plugin adds works.** Only the part of a plugin that runs in DSH itself is checked, not the part in the window.
- **Whether a model replies.** A server that lists its models can still fail to answer a question. Finding out costs money, so the page doesn't try.
- **Keys of some providers.** Some clouds list their models to anyone. The page asks those a second time without the key, and says that the key was not checked. For providers that come with DSH, the page often can't know how the key is sent. It then asks without the key and says that it was not checked. Providers without a fixed address (some clouds) can't be asked at all.
- **The version of an extension from a store.** The extension doesn't send it.
- **That a host's plugins are in step.** dsh-remote writes down problems, not success, so the page can only say that no problem was reported since the host connected.

## What it contacts and reads

- `GET` of the model list at each configured provider's own address, with the key and headers you set up for it, at most once a minute while the page is open (again when the first answer was slow, and once without the key to see whether the list is open to anyone) and when you press **Check again**. It does not follow redirects. DeepSeek is not contacted without a saved key or a sign-in.
- Keys are read from DSH's own store for that request. They are not shown, stored or logged, and error texts are cleaned of anything that looks like a key, token or password.
- Session logs in `~/.dsh/sessions`, and dsh-remote's copies of those on hosts, that changed in the last 24 hours. They are read from the end, in a separate thread, so conversations don't slow down. What was read once is not read again. On a busy day the first reading takes some seconds; the rest of the page doesn't wait for it.
- dsh-remote's `plugin.log` per host, and dsh-browser-agent's extension version and record of browser calls.

It writes no files. The page gets its data from a route of DSH (`POST /api/health-check.report`) that only you can use.

## Configuration

Nothing needs to be set. If DSH's folders are somewhere else, set these in the profile's plugin settings:

| Key | Default | |
|---|---|---|
| `sessionsDir` | `~/.dsh/sessions` | session logs to read |
| `remoteDir` | `~/.dsh/remote` | dsh-remote's folder |

## Development

```sh
pnpm install
pnpm test            # vitest, with made-up logs and local servers
pnpm run typecheck
pnpm run build
pnpm run smoke       # the page in a real DSH with a temporary home (needs Chrome, or CHROMIUM_PATH)
```

Releases: bump `package.json` and push a `vX.Y.Z` tag; the release workflow tests, attests and publishes to npm through trusted publishing.

## More DSH plugins

Part of a suite of 13 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugins by [@natgurlain](https://github.com/natgurlain):

- [dsh-browser-agent](https://github.com/natgurlain/dsh-browser-agent) — an AI agent for your real browser that asks before it acts
- [dsh-token-usage](https://github.com/natgurlain/dsh-token-usage) — where your tokens go, by day, model, project and session
- [dsh-prompt-improver](https://github.com/natgurlain/dsh-prompt-improver) — an Improve button that rewrites your draft using your project's real files
- [dsh-dreaming](https://github.com/natgurlain/dsh-dreaming) — reviews past sessions between conversations, consolidates them into versioned memory
- [dsh-code-checker](https://github.com/natgurlain/dsh-code-checker) — after each edit, the agent sees the type errors and missing imports it introduced
- [dsh-backup-model](https://github.com/natgurlain/dsh-backup-model) — a backup model that answers when your own can't be reached
- [dsh-approvals-relay](https://github.com/natgurlain/dsh-approvals-relay) — approval cards that reach you, with Mac and phone notifications
- [dsh-dev-ports](https://github.com/natgurlain/dsh-dev-ports) — agents take ports from your machine's registry and hand you friendly URLs
- [dsh-queue-keeper](https://github.com/natgurlain/dsh-queue-keeper) — queued messages survive restarts
- [dsh-free-web-search](https://github.com/natgurlain/dsh-free-web-search) — free web search: Tavily, Brave, SearXNG, X via Grok, Wikipedia/Hacker News
- [dsh-self-context](https://github.com/natgurlain/dsh-self-context) — a working graph plus reversible fold/unfold of the agent's history
- [dsh-remote](https://github.com/natgurlain/dsh-remote) — work on SSH hosts from the desktop app

## License

[MIT](LICENSE) © 2026 Nat Gurlain
