# Shoal 群游

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/media/shots/hero-en-black.webp">
  <img src="site/media/shots/hero-en-white.webp" alt="Shoal on a Mac, where the lead is splitting a task across several AIs, next to the iPhone app listing the same chat and its jobs" width="100%">
</picture>

**Talk to one lead. Several AIs swim off with the work and come back when it's done. Away from your desk, carry on from your phone.**

Shoal is an open-source macOS app. You describe the outcome you want. The lead splits the work, hands the pieces to AIs you already use, such as Claude, Codex, Antigravity and Grok, and checks what comes back before passing it to you. In the water on the right of the window, each text-drawn shark is one of them, so you can see who is working on what and how far along they are.

[Website](https://1518213712-eng.github.io/shoal/) · [中文](README.md) · [Design notes (Chinese)](docs/design.md)

## Why

With a few AI subscriptions, one change can mean several windows. You remember who still has quota, carry the task and its context across, then stitch the answers together. You end up as the messenger between them.

Shoal takes that part over. You give the lead a goal. It picks agents from the roster you set up, weighs difficulty against remaining quota, checks each result and sends back anything that falls short. Open any shark when you want the details.

## What it does

- **The right agent for each job.** Every type of task has its own first choices and backups, so one provider can write code while another reviews it. Backups step in when the first choice is unavailable.
- **Work you can watch.** Jobs run side by side with separate progress. Stop one and the rest carry on.
- **You choose what to approve.** Review a request on your Mac, in the iPhone app or in a phone browser. Choose “Allow once” or “Deny”. When Shoal can remember your choice, you can also approve the agent for this conversation or the entire project.
- **Quotas in one place.** Remaining subscription limits, reset times and API balances are listed together wherever they can be read.
- **Out of quota? It waits, then carries on.** Work that stopped halfway resumes by itself once the quota resets. If you would rather not wait, hand it to another provider.
- **Earlier chats, continued.** Sync local conversations from supported CLIs and desktop apps and pick them up inside a project.
- **All of Shoal on your phone.** Read chats, start work and answer requests from a phone browser or the iPhone app. The phone also works as a trackpad and keyboard for the Mac's screen. Turn on Game keys to hold keys down or press several at once.
- **Pair with a QR code or six digits.** The phone shows a 6-digit code. Type it into Connect on the Mac and you're in.
- **Dark or locked, still within reach.** Turn the display on and unlock the Mac from your phone. The Mac stays awake with its screen locked or off: always on power, and on battery while it has 20% or more.
- **Pick your picture quality.** By default it stays smooth in motion and fills in the Mac's own pixels when it stops, so small text reads clearly when you zoom in. Or save data all the time, or keep it sharp all the time.
- **Chat without capturing the screen.** Your Mac closes the capture window when you only use chat on your phone.
- **Lose the picture, keep the connection.** If the screen feed drops, chats, approvals and file transfers carry on while it recovers. Leave Shoal on your phone and come back to the page you were on.
- **Shelf.** Drop in files, photos or text, and any device connected to that Mac can pick them up. Items are cleared after 7 days.
- **Clipboards that match.** Copy on one device, paste on the other. Two connected Macs stay in step all the time, and the iPhone app does while it is open. In a phone browser, use the paste box in Shelf.
- **It comes to you.** The iPhone app distinguishes “1 pending approval” from “1 question to answer”. It can also notify you when work finishes or stops. The web version can too, once you have set up a fixed address and added it to your Home Screen.
- **Mac desktop widget.** Turn it on in View → Desktop Widget. It’s off by default. Check how many jobs are running or waiting for you, open Shoal or start a new chat.
- **iPhone Home Screen widget.** Check active jobs, pending approvals and questions. The medium widget also lets you start a chat or open your Mac’s screen.
- **Mac to Mac.** Follow another Mac's work and operate its screen, with Shelf and the clipboard included.

One request, several agents at work. You set the roster, and agents ask before acting.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/team-en-black.webp"><img src="site/media/shots/team-en-white.webp" alt="Chat page: the lead splits a task across several AIs, and each shark on the right is an agent" width="100%"></picture>
</p>

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/table-en-black.webp"><img src="site/media/shots/table-en-white.webp" alt="Roster: first choices and backups for each kind of task" width="380" vspace="6"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/ask-en-black.webp"><img src="site/media/shots/ask-en-white.webp" alt="Approval: an agent asks to run a command and waits for you" width="380" vspace="6"></picture>
</p>

The iPhone app, its Home Screen widgets, and the trackpad in a phone browser.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/iphone-en-black.webp"><img src="site/media/shots/iphone-en-white.webp" alt="iPhone app: projects, chats, progress for each job and quota" width="250" vspace="6"></picture>
  <img src="site/src/app-shots/widget-en.webp" alt="Widgets on the iPhone Home Screen: how many jobs are running and waiting for you" width="250" vspace="6">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/phone-en-black.webp"><img src="site/media/shots/phone-en-white.webp" alt="Phone web page: the Mac screen above, a trackpad below" width="250" vspace="6"></picture>
</p>

Shelf: photos, files and text from your phone and your Mac in one place.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/shelf-en-black.webp"><img src="site/media/shots/shelf-en-white.webp" alt="The Shelf page on the Mac, with each item marked as from the iPhone or this Mac" width="100%"></picture>
</p>

Pairing: scan the code, or type the 6 digits shown on your phone.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/connect-en-black.webp"><img src="site/media/shots/connect-en-white.webp" alt="Connect page: the six pairing-code boxes and a QR code" width="100%"></picture>
</p>

Quota: what is left with each provider and when it resets.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/quota-en-black.webp"><img src="site/media/shots/quota-en-white.webp" alt="Quota page: remaining quota and reset times for each subscription" width="100%"></picture>
</p>

## Supported services

| Subscription | Local command | Role in Shoal |
|---|---|---|
| Claude Code, Codex, Antigravity, Grok | `claude`, `codex`, `agy`, `grok` | Lead or worker |
| OpenCode, Kimi, Qwen, MiniMax, WorkBuddy | `opencode`, `kimi`, `qwen`, `mcode`, `codebuddy` | Worker |
| ZCode | `zcode` | Account detection and quota only. Its CLI has no per-action approval, so it is used only when another tool assigns work from the roster |

**Model APIs** come with presets for Anthropic, OpenAI, Google Gemini, xAI, MiniMax, DeepSeek, OpenRouter, SiliconFlow, Kimi, Zhipu GLM, Qwen and Doubao. Custom OpenAI-compatible and Anthropic-compatible endpoints work as well.

Coding through an API still needs a matching CLI. Depending on the protocol and provider, that can be Claude Code, Codex, OpenCode, Qwen or Antigravity, and the CLI decides whether the connection can lead. Google Stitch is a separate design tool that needs no CLI and cannot lead.

A Codex lead on a subscription can control Mac apps through Computer Use in the ChatGPT desktop app. Install and enable Computer Use in the desktop app’s settings. In macOS System Settings, grant Screen Recording and Accessibility to Codex Computer Use. Shoal doesn’t need those permissions for this feature. Codex workers and leads in plan-only mode can’t use Computer Use.

## Getting started

You need an account that can lead: a Claude Code, Codex, Antigravity or Grok subscription, or an API key. Providers charge for usage as usual.

### Download

[Releases](https://github.com/1518213712-eng/shoal/releases/latest) has one installer for the Mac and one for the iPhone.

**Mac: `Shoal-0.3.9-arm64.dmg`**

1. You need an Apple silicon Mac with macOS 13 or later.
2. Open it and drag 群游 (Shoal) into Applications.
3. The app is not notarized by Apple, so macOS blocks it the first time. Double-click it once, close the message, then go to System Settings › Privacy & Security, scroll down and click Open Anyway.

If you would rather not run an app that isn't notarized, build it yourself.

**iPhone: `Shoal-0.3.9-unsigned.ipa`**

1. You need iOS 26 or later. If the browser is enough for you, there is nothing to install.
2. The package is unsigned and won't install as it is. Sign it with your own signing tool first.
3. If signing fails, use `Shoal-0.3.9-no-widget-unsigned.ipa`. It leaves out the iPhone Home Screen widget. The Mac desktop widget still works.

You can also build the app with Xcode from [ios](ios/README.md). It is not on the App Store.

### On your phone

1. On the Mac, open Connect and grant Screen Recording and Accessibility when asked.
2. Pick how to connect (Same Wi-Fi when you're at home), create a QR code and scan it with your phone.
3. Allow the phone on the Mac. With the app, choose Allow and remember so it can connect directly next time.
4. If scanning is awkward, tap Connect with a code in the app, pick a nearby Mac or enter its address, then type the six digits from your phone into Connect on the Mac. Typing the code counts as allowing it.

To pair by code over the same Wi-Fi, the Mac must already remember at least one device, so scan the first time. If you have set up a fixed address on your own domain, such as `shark.example.com`, the code works from the start, and opening that address in a phone browser shows six digits too.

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
bash tools/swap.sh  # puts it into Applications, keeping the old app and a copy of your data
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

The [documentation index](docs/README.md) and design notes are in Chinese. See [scheduling and approvals](docs/design.md), [accounts and quotas](docs/accounts.md), [remote control](docs/remote.md), [display and unlock](docs/power.md), [Shelf and clipboard](docs/tray.md).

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

**Two ways to skip future prompts.** Check the agent and project folder on the approval card first. “Allow for this conversation” covers that agent’s actions in that project for this chat, including delegated work. “Always allow in this project” covers the same agent across all chats in that project. Both are limited to the project folder shown on the card. Access to files outside it requires approval each time. Both apply to pending and future requests. Other agents and projects still need their own approvals, and questions still need an answer. To restore prompts, open Settings → Auto-approved permissions on your Mac and revoke the entry.

**Approvals have limits.** Shoal can only hold back requests that a CLI raises. Some edits and commands may run without a prompt. Commit or back up a folder before handing it to an AI.

**Remote control hands this Mac to the other device.** That goes for a phone and for another Mac. It needs the Screen Recording and Accessibility permissions. On the same Wi-Fi the page loads over HTTP while screen and input are encrypted separately, so pair only on networks you trust. Away from home, traffic goes through Cloudflare Tunnel and needs `cloudflared`, which you can install from Connect. Setting up a direct connection contacts STUN servers run by Cloudflare and Xiaomi. A device you chose to remember can reconnect at any time, so remove the ones you no longer use. On the same Wi-Fi they find this Mac again through Bonjour, which advertises a random identifier instead of its name.

**Unlocking uses your Mac login password.** It travels to the Mac over the encrypted connection, is used once in memory, and is never saved to disk or logged there. In the iPhone app you can choose Remember with Face ID, which keeps it in that phone's keychain and asks for your face each time. Five wrong attempts in a row mean a 10-minute wait.

**Shutting down has to be allowed once on the Mac.** Until then, a phone can't do it.

**Shelf and the clipboard.** Shelf items are stored in this Mac's data folder, readable only by your user account. Shoal reads the contents of the clipboard only while a device is connected, and skips anything a password manager marks as confidential. You can turn syncing off on the Tray page on the Mac.

**Notifications leave out the conversation itself.** They carry the chat's title and a short status, such as “1 pending approval” or “1 question to answer”. In the app they arrive over its own connection to the Mac. For the web version they are encrypted on the Mac, then delivered by the browser vendor's push service.

Follow each provider's terms when you use a subscription. If you find a security problem, please [report it privately](https://github.com/1518213712-eng/shoal/security/advisories/new) instead of opening a public issue.

## Known limits

- macOS only. The installer is for Apple silicon and is not notarized by Apple. You may need to grant Screen Recording and Accessibility again after each update.
- A Mac that is fully shut down can't be reached until someone presses the power button. Closing the lid puts it to sleep. From there, another Mac running Shoal on the same local network can try to wake it, but that doesn't always work.
- The Mac stays awake only while Always reachable is on (it is by default) and there is a reason to: a device is connected, Shoal is waiting for a remembered device, or work is unfinished.
- Unlocking, the Home Screen widget and background notifications in the app have not been tried on enough real devices yet. The same goes for Mac to Mac.
- With notifications on, the app uses a little more battery. If you swipe it away or turn the phone off, they stop until you open it again.
- iOS doesn't let apps touch the clipboard in the background, so it syncs only while Shoal is open. Only text and images are synced.
- After re-signing, the widget may not be able to read the app's data. In that case it shows only its buttons.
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
