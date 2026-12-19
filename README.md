# Don Winrad's Counter Strike — Version 3

A real-time, camera-based tag game for up to **10 phones** (5 vs 5). Each player wears a printed
marker; you aim your phone's crosshair at an opponent's marker and tap FIRE. Paper markers only —
never real weapons, never aim at faces.

## What's new in V3
- **Unique marker per player** (ArUco tags, 36h12 dictionary). RED = #1–#5, BLUE = #6–#10. Damage now goes to the player you actually aimed at.
- **Server-checked shots**: the server owns HP, ammo, reload, fire-rate, spawn shield and team rules. No friendly fire.
- **Rounds**: lobby → READY → 3-2-1 → 3-minute round → win by elimination (or most HP at time-up) → scoreboard → lobby. Running score per room.
- **Rejoin**: a phone that drops (or refreshes) comes back with the same marker and HP within 60 s.
- **Team balance**: AUTO team, 5 per team, 10 per room.
- **Feel**: synthesized gun/hit/reload/countdown sounds, kill feed, hit markers, damage flash, low-HP warning, enemy/teammate crosshair lock with name + HP.
- **Phone friendly**: screen stays awake, full-screen, installable as an app (PWA).
- **/markers.html**: print-ready sheet of all 10 markers with a size slider.

## Run it
1. Install Node.js 18+.
2. `npm install` then `npm start` (opens on port 3000).
3. Phones need **HTTPS** for the camera. Quickest: deploy (below).

### Deploy free on Render
1. Put this folder in a GitHub repo.
2. Render → New → Blueprint → pick the repo (it reads `render.yaml`). You get an `https://…onrender.com` link.
3. Everyone opens that link in Chrome/Safari, enters the same **room code**, and joins. (Free instances can sleep when idle; the first load may take a moment.)

## How to play
1. Print `/markers.html` (default 12 cm). Stick a marker on each player's chest and back — flat, matte, uncovered, white border kept.
2. Join, tap **I'M READY**. The round starts when everyone is ready and both teams have a player.
3. Crosshair on an enemy marker turns red and shows their name/HP. Tap **FIRE**. 5 hits (20 each) eliminate a player. 30 rounds per magazine, 1.8 s reload.
4. No printer? In the lobby tap **SHOW MY MARKER** and show the phone screen to a friend's camera.

Scan range is roughly **25 × marker size** (12 cm ≈ 3 m, 20 cm ≈ 5 m) in good light.

## Tests
`npm test` runs a scripted match against the real server (markers, rate limit, ammo, reload, shield, friendly fire, rejoin, round end, room limits).

## Known limits (honest notes)
- The phone reports which marker was under the crosshair; the server cannot see the camera. A player who edits the page's code could claim hits, so this suits trusted groups (class/friends), not public matches.
- A marker is only detected if it faces the camera, is lit and is large enough in the image. Glare, folds and strong backlight hide it.
- Tested here with a simulated camera and a scripted server match; please also try it on real phones before a big game.
