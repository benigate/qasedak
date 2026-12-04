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
