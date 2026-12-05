# Qasedak — V4 Foundation

A lightweight, bilingual (Persian/English) progressive web app foundation for the Qasedak concept.

## Files
- `index.html`: app structure and navigation
- `style.css`: responsive mobile-first styling
- `app.js`: language toggle, local message drafts/history, and local seed counter
- `manifest.webmanifest`: PWA metadata
- `sw.js`: basic offline app shell caching

## Important limitations
This is a front-end prototype only. Messages are stored in the current browser using localStorage. They are **not** delivered to another person. There is no account system, backend, database, real recipient matching, push notification, or live game logic yet.

## Run
Serve this folder from any static web host over HTTPS. Open the URL on a phone and use the browser's install/add-to-home-screen option where available.

## Privacy
Do not store sensitive personal information in this prototype. Clearing browser data may erase locally stored messages.

## Product principle
Every dandelion carries a message. Every message holds a possibility.


## Product principles

- Encounters are serendipitous: people meet only when both have released a dandelion. There is no public user directory or direct username targeting.
- Both people review each other's public profile and biography before choosing.
- A connection requires mutual approval and one additional dandelion from each person.
- A person with no dandelion may request one optional sacrifice gift per encounter. The giver earns the Selfless badge only when the connection completes.
- Encounters expire after 48 hours; a sacrifice request expires after 24 hours.
- Declining lets both dandelions continue to new people. Safety blocking is free and prevents future matching between the pair.
- The profile biography is free-form, with a 200-word limit.
- Beta wallets currently receive 3 starter dandelions; replenishment/earning rules are intentionally not implemented until the economy is agreed.

## Background audio direction

- Use an original, subtle ambient soundscape rather than a recognizable copyrighted song.
- Audio is optional and off by default; never autoplay.
- Add a clear play/pause control and a volume control, with a gentle fade in/out.
- Remember the user's choice on that device, and respect reduced-motion/data-saving preferences.
- Keep the experience fully usable in silence; music must never be required for navigation or interaction.
