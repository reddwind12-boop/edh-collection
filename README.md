# EDH Collection

A standalone app for tracking Magic: The Gathering Commander decks, the cards you own, and what you still need to buy. It installs on Windows and on phones as a home-screen app, and works offline.

- **Collection**: every card your decks need. Cards you still need are listed first, with TCGplayer and Mana Pool prices.
- **Decks**: each deck's required list. Cards you don't own enough of are marked red.
- **Buy or export**: send a deck's missing cards to TCGplayer Mass Entry, or copy them for Mana Pool's Mass Entry. You can also download the list as .txt or .csv.
- **Printings**: pick the exact printing you own, with card art, set, collector number and foil.
- **Rules**: each card needs at most 3 copies across your decks (adjustable). A card over $20 that's in several decks needs just 1 copy (adjustable).

## How prices stay fresh
`.github/workflows/deploy.yml` runs every day. It downloads Scryfall's bulk card data and Mana Pool's public price export, builds `data/cards.json` and `data/p/*.json` with `scripts/build_data.py`, and deploys the site to GitHub Pages. The app itself only loads files from its own site and card images from Scryfall.

## Sharing it with friends
Anyone can open the app's link and keep their own collection. Each person's collection is stored only in their own browser, and in their own private gist if they turn on sync. New users start with an empty collection. They can add their own decklists, or tap **Load the starter decks** to begin with this repository's 70 decks.

## Your data
Your collection is saved in your browser on each device. To keep a phone and a PC in step, turn on sync in Settings with a GitHub token that has only the `gist` scope. Your collection is then kept in a private gist. Settings also has backup download and restore.

## Running it yourself
```
python scripts/build_data.py      # downloads data (needs internet), writes data/cards.json and data/p/
python -m http.server 8000        # then open http://localhost:8000
```

Card data and images © Wizards of the Coast, provided by [Scryfall](https://scryfall.com). Prices from TCGplayer (through Scryfall) and [Mana Pool](https://manapool.com). This project isn't affiliated with any of them.
