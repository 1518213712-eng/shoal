# Shoal 群游

**Talk to one lead. Several AIs swim off with the work and come back when it's done. Away from your desk, carry on from your phone.**

Shoal is an open-source macOS app. You describe the outcome you want. The lead splits the work, hands the pieces to AIs you already use, such as Claude, Codex, Antigravity and Grok, and checks what comes back before passing it to you. In the water on the right of the window, each text-drawn shark is one of them, so you can see who is working on what and how far along they are.

[Website](https://1518213712-eng.github.io/shoal/) · [中文](README.md) · [Design notes (Chinese)](docs/design.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/media/shots/team-en-black.webp">
  <img src="site/media/shots/team-en-white.webp" alt="The lead splits a task between several AIs, each shown as a shark on the right" width="100%">
</picture>

## Why

With a few AI subscriptions, one change can mean several windows. You remember who still has quota, carry the task and its context across, then stitch the answers together. You end up as the messenger between them.

Shoal takes that part over. You give the lead a goal. It picks agents from the roster you set up, weighs difficulty against remaining quota, checks each result and sends back anything that falls short. Open any shark when you want the details.

## What it does

- **The right agent for each job.** Every type of task has its own first choices and backups, so one provider can write code while another reviews it. Backups step in when the first choice is unavailable.
- **Work you can watch.** Jobs run side by side with separate progress. Stop one and the rest carry on.
- **Asks before acting.** See the command, file change or tool call an agent is requesting, then allow it once, always allow it in the project, or decline.
- **Quotas in one place.** Remaining subscription limits, reset times and API balances are listed together wherever they can be read.
- **Out of quota? It waits, then carries on.** Work that stopped halfway resumes by itself once the quota resets. If you would rather not wait, hand it to another provider.
- **Earlier chats, continued.** Sync local conversations from supported CLIs and desktop apps and pick them up inside a project.
- **All of Shoal on your phone.** Scan a code, then use a phone browser or the iPhone app to read chats, start work and answer requests. The phone doubles as a trackpad and keyboard, shows windows in portrait, and passes files and the clipboard both ways.
- **Power from anywhere.** Lock, dim, sleep, restart or shut down the Mac from your phone, or wake it when it is asleep. Set a time for it to start, or let it wake by itself when a quota resets and carry on.
- **Mac to Mac.** Follow another Mac's work and operate its screen, with everything the phone can do.
- **It comes to you.** Get a reminder on your phone when something needs your approval, finishes or stops.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/table-en-black.webp"><img src="site/media/shots/table-en-white.webp" alt="The roster: first choices and backups for each type of task" width="49%"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/ask-en-black.webp"><img src="site/media/shots/ask-en-white.webp" alt="An agent asks to run a command and waits for a decision" width="49%"></picture>
</p>
<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/quota-en-black.webp"><img src="site/media/shots/quota-en-white.webp" alt="Remaining quota and reset times for each subscription" width="75%"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/phone-en-black.webp"><img src="site/media/shots/phone-en-white.webp" alt="The phone page showing the Mac's screen and a pending request" width="21.6%"></picture>
</p>

## Supported services

| Subscription | Local command | Role in Shoal |
|---|---|---|
| Claude Code, Codex, Antigravity, Grok | `claude`, `codex`, `agy`, `grok` | Lead or worker |
| OpenCode, Kimi, Qwen, MiniMax, WorkBuddy | `opencode`, `kimi`, `qwen`, `mcode`, `codebuddy` | Worker |
| ZCode | `zcode` | Account detection and quota only. Its CLI has no per-action approval, so it is used only when another tool assigns work from the roster |

**Model APIs** come with presets for Anthropic, OpenAI, Google Gemini, xAI, MiniMax, DeepSeek, OpenRouter, SiliconFlow, Kimi, Zhipu GLM, Qwen and Doubao. Custom OpenAI-compatible and Anthropic-compatible endpoints work as well.

Coding through an API still needs a matching CLI. Depending on the protocol and provider, that can be Claude Code, Codex, OpenCode, Qwen or Antigravity, and the CLI decides whether the connection can lead. Google Stitch is a separate design tool that needs no CLI and cannot lead.

## Getting started

You need an account that can lead: a Claude Code, Codex, Antigravity or Grok subscription, or an API key. Providers charge for usage as usual.

### Download

1. Get the `.dmg` from [Releases](https://github.com/1518213712-eng/shoal/releases/latest). It needs an Apple silicon Mac with macOS 13 or later.
2. Open it and drag 群游 (Shoal) into Applications.
3. The app is not notarized by Apple, so macOS blocks it the first time. Double-click it once, close the message, then go to System Settings › Privacy & Security, scroll down and click Open Anyway.

If you would rather not run an app that isn't notarized, build it yourself.

> The 0.2.0 installers are still being tried on real devices. Releases currently has 0.1.0, without the iPhone app, resuming after a quota reset, power controls or Mac to Mac. To use those now, build from source.

### On your phone

1. On the Mac, open Connect and pick how to connect (Same Wi-Fi when you're at home). Then create a QR code and scan it with your phone.
2. The browser is enough, with nothing to install. Each pairing has to be allowed on the Mac.
3. If you prefer an app, Releases has an unsigned `.ipa`. It needs iOS 26 or later and your own signing tool. You can also build it with Xcode from [ios](ios/README.md). It is not on the App Store.

### Build from source

- macOS 13 or later. Shoal has only been used on Apple silicon so far; Intel Macs are untested.
- Xcode Command Line Tools. Run `xcode-select --install` if you don't have them.
- Node.js 22.15 or later.

```sh
git clone https://github.com/1518213712-eng/shoal.git
cd shoal
npm ci
npm run dev
```

The first run compiles a few small native helpers and downloads Electron.

### Once it opens

1. Sign in to a subscription or add an API key. Shoal helps you install a missing CLI.
2. Choose a project folder the AIs may read and change.
3. Review the roster and send your first task. If you want a safe one to try: “Find this project's test entry points and list the commands to run them. Don't change any files.”

If you built from source and want to install it as an app, package it once. Drawing the icon needs Python 3 and Pillow:

```sh
python3 -m pip install pillow
npm run pack        # writes dist/群游.app and replaces an older copy there
```

## How it works

```mermaid
flowchart TB
  you(["You"]) --> ui["Desktop UI<br/>Electron"]
  phone(["Phone browser, iPhone app<br/>or another Mac"]) <-->|"LAN or Cloudflare Tunnel"| gate["Phone gateway"]
  ui <--> hub["Local hub<br/>127.0.0.1 only"]
  gate <--> hub
  gate <--> act["Screen capture and input"]
  hub <--> cli["Provider CLIs"]
  cli <--> ai["AI services"]
```

The hub manages projects, conversations and assignments. Every AI works through a CLI that you installed and signed in to yourself. For API connections, the CLI sends its requests through a relay on your Mac. Phones connect through a separate gateway.

The design notes are in Chinese: [scheduling and approvals](docs/design.md), [accounts and quotas](docs/accounts.md), [remote control](docs/remote.md), [power and wake](docs/power.md).

## Privacy and security

Shoal can read and write files and run commands in your projects, and a paired phone can operate the whole Mac. Please read this section before you use it.

**What stays on your Mac.** Project indexes, conversations, settings and pairing records live in `~/.sharkpool`. Development builds use `.dev/` in the checkout, and `SHARK_HOME` overrides both. API keys are stored in plain text in `channels.json` in that folder, with file mode `0600`. Anything running as your macOS user can read them, including an AI you allow to run commands. Shoal has no server or accounts of its own and collects no usage data.

**What leaves it.** Tasks, conversation context, relevant file contents and tool output go to the AI providers working on the job, and to any API relay or external tool you configure. Only connect endpoints you trust.

**What it reads from other tools.** These happen automatically once the app is open, without asking about each one:

- It checks which CLIs are installed and signed in.
- For quota checks it reads the login tokens that Kimi, MiniMax and WorkBuddy keep on your Mac, or the Zhipu key in ZCode's settings, and sends each one only to that provider's own API.
- It syncs local conversations from supported CLIs and desktop apps. You can switch any account to manual sync in Settings.
- It reads connections that could be imported from 百工镇 and Mac 实用工作台, two other tools by the same author. If you don't have them, there is nothing to read. Nothing is saved until you choose to import it.

Two actions change files that belong to other tools, and only when you trigger them. Unifying skills with the same name moves differing copies aside and creates symbolic links. Turning on “Apply to terminal and desktop apps” in the roster edits each tool's global instruction file, and turning it off removes the section Shoal wrote.

**Quota checks through a website.** Some providers have no quota API. After you choose to sign in, Shoal opens the provider's console in its own browser window, keeps that session on your Mac and refreshes the numbers from then on. Google does not allow sign-in from embedded windows, so Shoal opens Google's sign-in page with a Safari or Firefox browser identity. That goes against Google's sign-in policy. Skip this option if it concerns you.

**Approvals have limits.** Shoal can only hold back requests that a CLI raises. Some edits and commands may run without a prompt. Commit or back up a folder before handing it to an AI.

**Remote control hands this Mac to the other device.** That goes for a phone and for another Mac. It needs the Screen Recording and Accessibility permissions. On the same Wi-Fi the page loads over HTTP while screen and input are encrypted separately, so pair only on networks you trust. Away from home, traffic goes through Cloudflare Tunnel and needs `cloudflared`. Setting up a direct connection contacts STUN servers run by Cloudflare and Xiaomi. A device you chose to remember can reconnect at any time, so remove the ones you no longer use. On the same Wi-Fi they find this Mac again through Bonjour, which advertises a random identifier instead of its name.

**Power control needs your permission on the Mac first.** Restart and shut down work only after you allow them once on that Mac. Scheduled starts need a small helper and an administrator password, and you can remove the helper from Connect.

**Reminders leave out conversation text by default.** Web push is encrypted on the Mac before it is sent. With Bark, the default message says only that something is waiting for you.

Follow each provider's terms when you use a subscription. If you find a security problem, please [report it privately](https://github.com/1518213712-eng/shoal/security/advisories/new) instead of opening a public issue.

## Known limits

- macOS only. The installer is for Apple silicon and is not notarized by Apple. You may need to grant Screen Recording and Accessibility again after each update.
- A Mac that is fully shut down cannot be woken over the network. A sleeping one is woken by another Mac running Shoal on the same local network. Ethernet is more dependable, and Wi-Fi alone may not work. With FileVault on, someone has to enter the password at the Mac after a restart.
- The iPhone app has been tested only in the simulator. Waking, scheduling and Mac-to-Mac have not been tried on enough real devices yet.
- Some quota readings rely on interfaces or pages that providers have not formally published, and may stop working when those change.
- The code still carries the earlier names `shark-pool` and 鲨鱼池.

## Repository and development

| Directory | Contents |
|---|---|
| [shared](shared/), [product](product/) | Common types, protocols, product settings and translations |
| [app](app/src/), [shell](shell/), [native](native/) | Desktop UI, Electron shell and native helpers |
| [hub](hub/src/) | Accounts, CLI drivers, scheduling and phone gateway |
| [phone](phone/src/), [ios](ios/), [site](site/) | Phone web client, iPhone app and website |
| [tools](tools/), [docs](docs/) | Build scripts and design notes |

```sh
npm run typecheck                    # type check
SHARK_HOME=$(mktemp -d) npm test     # tests
npm run build                        # UI, hub and phone page
node tools/i18n.mjs                  # look for missing translations
bash native/web/build.sh             # helper for signing in to Google sites in development
ios/test.sh unit                     # iPhone app unit tests, needs Xcode
ios/build-ipa.sh                     # unsigned iPhone package
```

[Issues](https://github.com/1518213712-eng/shoal/issues) and pull requests are welcome. For a bug, include steps to reproduce and your macOS and CLI versions, and remove keys, QR codes and private conversations. For a change, include the results of the checks above.

## License and credits

The code is released under [Apache-2.0](LICENSE). Copyright 2026 Calvin Du.

The text-drawn sharks build on [ascii-sharks](https://github.com/stackedlol/ascii-sharks) (MIT). Fonts, icons and other third-party material are listed in the [third-party notices](THIRD_PARTY_NOTICES.md). AI product names, trademarks and logos belong to their respective owners, and Shoal is not affiliated with them.
