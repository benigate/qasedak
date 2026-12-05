# Qasedak

Qasedak is a bilingual (Persian/English), mobile-first web app built around serendipitous encounters and private messaging.

## Live app

https://benigate.github.io/qasedak/

## Architecture

- `index.html`, `style.css`, and `app.js`: browser application and interface.
- Appwrite Account: email/password accounts and email verification.
- Appwrite TablesDB: public profile fields plus private wallets, matching preferences, dandelion flights, encounters, connections, blocks, badges, and messages.
- `qasedak-core`: authenticated server-side matching, seed accounting, mutual approval, safety blocking, sacrifice gifts, and connected messaging.
- `qasedak-inbox`: authenticated inbox retrieval, filtered to the signed-in user.
- GitHub Actions: deploys GitHub Pages, provisions Appwrite schema, and deploys Appwrite functions.

## Product rules

- Adults 18+ only. Email verification is required before matching or messaging.
- Usernames are unique. Email is private; public profile fields are display name, username, and optional biography.
- Encounters are serendipitous: both people must release a dandelion. There is no public directory or direct username targeting.
- Matching respects both users' gender preferences and excludes previous pairs and blocked users.
- Both people can review the other's profile and biography before deciding.
- A connection requires mutual approval and one additional dandelion from each person.
- A person with no dandelion may request one optional sacrifice gift per encounter. The donor spends two dandelions (one gift and one for their own approval); the donor earns the Selfless badge when the connection completes.
- Encounters expire after 48 hours; sacrifice requests expire after 24 hours. Expiration is processed when a user next calls the core function.
- Declining requeues both dandelions. Safety blocking is free and prevents future matching between the pair.
- The biography limit is 200 words. Messages are limited to 500 characters and only available between connected users.
- Beta wallets start with 3 dandelions. Replenishment and earning rules are not implemented yet.

## Security notes

- Matching preferences and wallet data are stored in private tables and accessed by server functions.
- Message table permissions do not allow direct browser writes. Messages are created by the core function only after checking an active connection.
- Inbox responses are derived from the authenticated Appwrite identity and filtered to messages where that user is sender or receiver.
- Do not commit API keys, credentials, or other secrets. The Appwrite API key is stored as a GitHub Actions secret.

## Audio and performance direction

- Audio is optional and off by default; never autoplay.
- Keep the experience fully usable in silence.
- Prefer optimized WebP/AVIF imagery, lazy loading, and lightweight motion.
