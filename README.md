# ArenaVault

**Browse your MTG Arena collection, theorycraft decks outside the game, and send them back to Arena.**

ArenaVault is a free Windows desktop app that reads your owned cards from a running MTG Arena client, then gives you a fast collection browser, a deck builder with live "will this deck work?" checks, an auto-builder that makes playable decks from what you own, and a netdeck checker that tells you what you're missing.

## Features
- **Collection browser**: filter by color, rarity, type, mana value, format legality, set, and owned / missing / short of a playset. Hover any card for a big preview.
- **Deck Builder**: click to add, shift-click for the sideboard, right-click to remove. Shows the live mana curve and a **deck check** (land count, color sources, interaction, curve), plus the **wildcards** still needed against the wildcards you have.
- **Auto-Build**: pick a format, colors and a game plan (aggro, midrange, control, tempo, ramp, spells, tribal), or choose *Not sure* and it builds and ranks the best decks you can make right now. It follows land and curve templates, uses dual lands you own, and prefers cards you have 3-4 copies of. Supports Brawl (picks a commander).
- **Netdeck Check**: paste any Arena-format list (MTGGoldfish, Aetherhub, Untapped...) to see % owned, wildcard cost, and owned substitutes for missing cards.
- **My Decks**: your ArenaVault decks plus your real Arena decks (read from the log) with completion %.
- **Set Progress**: playset completion per set.
- **Arena import/export**: copy any deck in Arena format, and paste Arena lists in.

## Install
1. Download the latest release zip from the [Releases page](../../releases) and unzip it.
2. Double-click **`Install ArenaVault.bat`**. If Node.js isn't installed, it offers to install it for you with winget.
3. Launch **ArenaVault** from the Desktop or Start menu.

To uninstall: Settings → Apps → Installed apps → ArenaVault → Uninstall.

> Windows SmartScreen may warn about an unrecognized app the first time, because the launcher isn't code-signed. Click **More info → Run anyway**. All source code is in this repo.

## Syncing your collection
1. Open MTG Arena and click **Collection** once.
2. In ArenaVault, click **Sync collection**.

Wallet, wildcards and deck lists come from Arena's `Player.log`. In Arena, keep **Settings → Account → Detailed Logs (Plugin Support)** turned on.

### How the sync works (and why it's safe)
Arena no longer writes your collection to its log, so ArenaVault does what trackers like Untapped do: it opens `MTGA.exe` with **read-only** access and finds the card id → count table in memory (`scanner/ArenaScan.cs`). It never writes to the game, injects code, or sends your data anywhere. Everything stays on your PC.

## Data & privacy
- Card data and images come from [Scryfall](https://scryfall.com) and are cached locally.
- Your collection, decks and settings live in the `data/` folder and never leave your machine.

## Building from source
No build step is needed. ArenaVault is plain Node.js (no npm packages). Run `start.bat` (or `node server.js`). On first run on Windows it compiles `ArenaVault.exe` (a tiny no-console launcher, `scanner/Launcher.cs`) with the C# compiler built into Windows.

## Disclaimer
ArenaVault is unofficial Fan Content permitted under the [Wizards of the Coast Fan Content Policy](https://company.wizards.com/en/legal/fancontentpolicy). Not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC. Card data and images are provided by [Scryfall](https://scryfall.com).

---
Made by **GRiDDiM**. Waiting in queue? Play free retro arcade games at **[ArcadeGridz](https://arcadegridz.com)**.

MIT License © GRiDDiM
