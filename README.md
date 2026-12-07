# Conn

**A team of AI agents that works on your machine.**

Conn turns the agent CLIs you already use into teammates: agents with a name, a role and a memory, that work in your folders, run routines on a schedule, message each other, and use a computer and a browser you can watch and take over. Everything runs on your own computer. Conn is also the workbench it started as: your coding agent next to your shell and a live browser, in one window.

[![Release](https://img.shields.io/github/v/release/umarbashirr/Conn?filter=v*&label=release)](https://github.com/umarbashirr/Conn/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20Android-lightgrey)](#install)
[![Stars](https://img.shields.io/github/stars/umarbashirr/Conn?style=social)](https://github.com/umarbashirr/Conn/stargazers)

![The agent applies a coupon on a cart page, then checks the new total in Conn's browser](docs/media/demo.gif)

## Bring the agent you already use

Conn runs the agent CLI you already have, with its own login. No API key and no new plan. If `claude --version` works in your terminal, it works in Conn.

**Claude Code** · **Codex** · **Cursor** · **Grok** · **OpenCode** · **GitHub Copilot**

## Teammates

- **Agents you talk to by name.** Start from a role (Builder, Tester, Researcher, Writer, Chief of staff) and give it a face, a folder and instructions. Each teammate chat reads like a messenger, and a teammate asks you with a card when it needs a decision.
- **Routines.** Weekdays at 9:00, every Friday, or whenever you press Run now. Keep Conn in the tray and they run while the window is closed.
- **A team, not a single agent.** Teammates message each other, a lead hands out work, and a teammate can hand a task to a project chat and report back.
- **Memory, history and skills.** Teammates save short notes as they work, search their own past chats, and keep procedures they worked out as skills. All of it stays on your computer.
- **A computer they can use.** With Docker, a teammate gets a Linux desktop. Watch it work, or take control and hand back.
- **Apps.** Connect GitHub and Gmail from the Marketplace, with secrets kept in Conn's Vault, and choose which teammates may use them.

## The workbench

- **A browser the agent can drive.** It loads your app, reads the page, clicks, fills forms, waits, reads the console and network, and takes screenshots it can actually see. Several steps go in one call, which keeps usage close to the agent on its own.
- **Point instead of describe.** Press `Ctrl+Shift+E`, click any element, and it lands in your message with its selector, size and a screenshot.
- **You decide how much it can do.** Four permission modes, the same for every agent: Plan only looks, Ask asks before each change, Auto stops on dangerous commands, and Full bypass asks for nothing. Your Claude Code permission rules and hooks still apply.
- **Any shell can drive the browser.** Scripts, tests and other agents use the same browser through the `conn` command, or through MCP with `conn setup project`.
- **It fits how you already work.** A local URL in the terminal becomes a one-click preview. Claude chats are the same ones `claude --resume` sees. Record the page as a video when a screenshot won't do. Keep up to eight projects and their worktrees in one window.
- **Every agent on one Board.** `Ctrl+Shift+M` shows every chat in every Conn window, plus the Claude Code sessions running in your terminals, sorted into Needs you, Working, Done and Recent.
- **Pipelines.** Save a workflow you repeat (plan, build, review, fix) as a YAML file, and start it in one go. Each stage runs in its own chat, optionally in a new worktree, and a gate waits for you before the next.
- **A phone companion.** Pair the Android app with a scan, then read your chats and send messages and photos from your phone.

![Conn with teammates and projects in the list on the left, the agent's browser steps in the chat, and the cart page open on the right](docs/media/conn.png)

## Install

**Linux** (Debian, Ubuntu, or any distro through the AppImage):

```sh
curl -fsSL https://raw.githubusercontent.com/umarbashirr/Conn/main/install.sh | sh
```

**Windows 10 and 11**, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/umarbashirr/Conn/main/install.ps1 | iex
```

Run the same command again to upgrade. Add `--user` on Linux to install without a password.

**Android:** download the phone companion `.apk` from the [releases](https://github.com/umarbashirr/Conn/releases), then pair it from **Settings → Phone** in Conn.

**macOS:** there's no build yet. You can [run Conn from source](CONTRIBUTING.md#run-it-from-source).

Every release, with checksums, is on the [releases page](https://github.com/umarbashirr/Conn/releases). The [site](https://getconn.netlify.app) has direct downloads.

## Quick start

1. Open Conn. First-run setup picks your agent CLI, your folders and a first teammate.
2. Start your dev server in Conn's terminal (`` Ctrl+` ``). When it prints a local URL, open it in the browser pane.
3. Ask the agent for a change and to check it in the browser, for example: *"Make the signup button the same height as the email field, and check it in the browser."*

## Documentation

The [Conn guide](docs/guide.md) covers everything in detail:

- [Install options](docs/guide.md#install) and building from source
- [Teammates](docs/guide.md#teammates): routines, memory, the computer, apps and the Vault
- [Projects](docs/guide.md#opening-a-project) and [worktrees](docs/guide.md#worktrees)
- [The agent panel](docs/guide.md#the-agent-panel), [the Board](docs/guide.md#the-board), [pipelines](docs/guide.md#pipelines) and [skills and MCP servers](docs/guide.md#skills-and-mcp-servers)
- [The terminal](docs/guide.md#the-terminal) and [recording the page](docs/guide.md#recording-the-page)
- [Using Conn from another agent](docs/guide.md#using-it-from-another-agent) and [keyboard shortcuts](docs/guide.md#keys)
- [How it fits together](docs/guide.md#how-it-fits-together) and [limits worth knowing](docs/guide.md#limits-worth-knowing)

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and [open an issue](https://github.com/umarbashirr/Conn/issues/new) before you start on anything large.

If Conn is useful to you, a ⭐ on GitHub helps other people find it.

## License

[MIT](LICENSE) © Umar Bashir Rather
