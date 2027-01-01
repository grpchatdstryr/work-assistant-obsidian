# Work Assistant for Obsidian

A calm kanban board for your work, right in your vault. Every card is a normal Markdown note, and the board wears your theme.

## Install

1. In Obsidian: Settings, Community plugins, Browse. Install **BRAT** and switch it on. It installs plugins straight from GitHub.
2. Press `Ctrl P` (`⌘ P` on a Mac), run **BRAT: Plugins: Add a beta plugin for testing**, and paste `grpchatdstryr/work-assistant-obsidian`. Pick **Latest version**, then **Add plugin**.
3. Click the board icon in the bar on the left.

BRAT looks for a new version each time Obsidian starts, and installs it. Your boards and settings stay.

**By hand:** download `work-assistant.zip` from the [latest release](https://github.com/grpchatdstryr/work-assistant-obsidian/releases/latest), unzip it into `.obsidian/plugins` in your vault, then switch on **Work Assistant** in Settings, Community plugins.

It needs Obsidian 1.8.7 or newer, and works on computers, phones and tablets.

![The board](docs/board.png)

It is the [Work Assistant](https://github.com/grpchatdstryr/work-assistant) board, rebuilt as an Obsidian plugin. Both use the same files, so a Work Assistant folder opens here as it is, and the other way around.

## What it does

- **Board:** six columns, drag with a mouse or a finger, priority, energy, due dates, tags with colors and icons.
- **Today:** a short list for the day in the side panel. Tomorrow, later and stale keep the rest quiet.
- **Timeline:** every due date on one strip, from a week to a year. Drag a card onto a day to set its date.
- **Quick add:** press N, type `fix vpn fri, bug, high`, done.
- **Inbox and parked ideas:** get a thought out of your head in one line, sort it later.
- **People:** who you work with on each board. Type `@` in a card to name someone.
- **Looking back:** weekly review, wins, a daily summary, and a "What I did" report to paste anywhere.
- **Focus:** one card, its next step, and a timer.
- **Notes and cards link both ways:** type `[[` in a card to link a note. A click opens it in a new tab and the card waits for you. Hover it with `Ctrl` (`⌘`) to peek. Notes that link to a card show up on it.
- **Files open as what they are:** click a board's `board.md` and the board opens, click a card's file and you get the card, which saves as you type. So you can link to them, pin them or bookmark them. The tab's menu has **Open as a note** for the plain text.
- **Cards in your notes:** a link to a card reads as its title, `![[` puts the card itself in the note with its checkbox, and `Ctrl` (`⌘`) over a link shows it in a small window. Your notes stay as you wrote them.
- **AI helpers, if you want them:** cards keep a handoff and a trail of why things changed. The plugin itself never talks to an AI.

![A card](docs/card.png)

## Your files

Everything lives in one folder, `Work Assistant` unless you change it:

```
Work Assistant/
  boards/
    house/
      board.md          the board: name, about text, today list, tag colors
      cards/            one note per card
      people/           one note per person
      inbox/            one note per thought
  trash/                deleted boards wait here
  backup/               old properties, from when cards were updated
```

A card:

```markdown
---
id: tmx1k2abc
title: Call the plumber
status: ready
priority: high
tags: [home]
due: 2026-12-24
next: Find the number
created: 2026-12-21T09:05:00
---

What you know so far.

## done when

The sink is dry.
```

The plugin changes only the lines it has to. Properties and text it doesn't know stay exactly as you wrote them.

**Times** (`created`, `updated`, `doneAt`, `archivedAt`) are Date & time properties. `due` is a Date, or a date with a time when something is due at a certain hour: `2026-12-24T15:00`. The Work Assistant app adds a time zone to its times, which Obsidian doesn't take. Cards from the app, or from an older version of this plugin, get a button on the board that updates them. It keeps the old properties in `backup/` first. The app reads both kinds.

**Writing in a card:** the big text boxes work like a note in live preview. Lists, boxes, links and bold text are drawn while you type, and the marks show where your cursor is. You can switch that off in the settings.

**Tag colors:** with Notebook Navigator, tags on your cards take the color and icon you gave them there. What you didn't set there comes from the board's own tag colors, and the window for a tag says which is which. A tag inside a tag shows only its own name on a card, `router` for `network/router`, like in Notebook Navigator's list of files. Point at it to see the whole name. If you set Notebook Navigator to show parent tags, the cards do too.

**Too many tags in your tag list?** With [Notebook Navigator](https://github.com/johansan/notebook-navigator), put `/Work Assistant` in its "Hide folders" setting. The boards still work, and their tags and untagged notes leave the list.

## Keys

On the board: `N` new card, `B` inbox, `P` park an idea, `/` search, `T` timeline, `?` all keys. On a card you point at: `D` done, `A` archive, `Shift` `D` delete, all with undo. `E` edits it. `C` copies its id: paste that in another card and it becomes a link. `Ctrl` or `⌘` while you point at a card on the board shows its note, and the middle mouse button opens the card in a new tab.

Every action is also a command, so you can give it your own key in Settings, Hotkeys. No keys are set for you. A set that works well:

| Command | Key on a Mac | Key on Windows |
| --- | --- | --- |
| Open the board | `⌥ ⌘ B` | `Ctrl Alt B` |
| Quick add a card | `⌥ ⌘ N` | `Ctrl Alt N` |
| Inbox: write down a thought | `⌥ ⌘ J` | `Ctrl Alt J` |
| Make a card from the selection | `⌥ ⌘ C` | `Ctrl Alt C` |

## The daily note

Off until you switch it on in the settings. It keeps today's cards as links in a small block in your daily note. It only ever changes the text between its own two marker lines.

## Privacy

No account, no tracking, no network. The plugin reads and writes files in your vault and nothing else.

## What is in this repo

You only need this part to change the plugin. To use it, install it as shown on top: no npm, no code.

| File or folder | What it is for |
| --- | --- |
| `src/` | The plugin's code, in TypeScript. |
| `styles.css` | How it looks. All colors come from your theme. |
| `manifest.json` | The name and version Obsidian reads. |
| `versions.json` | Which Obsidian version each plugin version needs. |
| `tests/` | Checks that your files are read and saved right. |
| `docs/` | The pictures on this page. |
| `package.json`, `package-lock.json` | The tools that build and check the plugin, for npm. |
| `tsconfig.json`, `esbuild.config.mjs`, `eslint.config.mjs` | One settings file per tool: TypeScript, the builder, the code checker. |
| `version-bump.mjs`, `.npmrc` | Change the version number everywhere at once. |
| `.github/` | GitHub runs the checks on every push, and builds a release for every version tag. |

**Why npm?** Obsidian can't run TypeScript. npm fetches the tools that turn `src/` into the one file Obsidian loads, `main.js`. That happens when the plugin is built, never on the computer of someone who uses it. Nothing from npm ends up in the plugin: the text editor in a card is the one Obsidian already has.

```
npm install      get the tools, once
npm run dev      build while you edit
npm run build    build main.js
npm test         check reading, saving, quick add and reports
npm run lint     check the code against Obsidian's rules
```

**Staying in step with Work Assistant.** Put a copy of it next to this folder and run `WA=../work-assistant npm test`. The test runs both side by side, and fails when one of them reads a word or saves a file differently.

**A release:** version numbers are year, month, and which release of that month it is: `27.1.1` is the first one of January 2027. They are shared with the Work Assistant app, so the same number means they go together. `npm version 27.1.1` changes it everywhere. Push the tag it makes, and GitHub tests it, builds it and makes the release.

## License

MIT. Icons are [Lucide](https://lucide.dev), which Obsidian ships.
