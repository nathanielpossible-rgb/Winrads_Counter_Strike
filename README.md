# Don Winrad's Counter Strike — Version 5

A real-time, camera-based tag game for up to **10 phones** (5 vs 5). Each player wears a printed
marker; you aim your phone's crosshair at an opponent's marker and tap FIRE. Paper markers only —
never real weapons, never aim at faces.

## What's new in V5
- **Free-for-all mode (default): no shirts, no markers, nothing to wear.** Everyone is an enemy; the camera finds people and the crosshair locks on. Last player standing wins the round. The first player to join a room picks its mode (FREE-FOR-ALL or TEAMS).
- **Reload by pointing the camera at the ground** (phone gyroscope). Hold it down for about a third of a second. Level or upright phones never trigger it. The RELOAD button still works. On iPhone the game asks for motion permission when you tap JOIN.
- **A gun on screen**: first-person pistol with recoil, muzzle flash and a lowering animation while reloading.
- In free-for-all, a shot only counts when another player's phone confirms it saw the shooter (or only one opponent is left). Otherwise the screen says NOT CONFIRMED instead of hitting a random player.

## Why GPS / compass is not used for hits
Phone GPS is only accurate to about 3–10 m (worse indoors and near buildings), which is as big as a classroom or small field, so it cannot say who is in front of you. Phone compasses drift by 10–20 degrees. They are fine for big outdoor games, not for close-range tag. The camera plus the other players' cameras is more accurate at this size. The gyroscope is used only for reload.

## What was new in V4 — automatic opponent detection (no marker needed)
- The phone's camera now **detects people automatically** (on-device AI, bundled in `public/vendor/human`, no internet service needed). Detected people get a box: **red = enemy / target**, **blue dashed = teammate**.
- When the crosshair is on a person, it locks (red) and **FIRE hits**. A teammate (same shirt colour) cannot be shot and does not use ammo.
- **Team colour:** wear a **RED** or **BLUE** shirt, vest or sash matching your team. Unknown colours count as targets.
- **Who gets hit?** (1) a readable marker is always exact; (2) otherwise the server picks the enemy whose own camera currently sees someone in the shooter's colour, closest to their crosshair; (3) if nobody sees the shooter, a random living enemy is hit ("guess"). With only one enemy in the fight it is always exact.
- Markers are now optional but still the most precise.
- First join downloads about 5 MB of AI files; the lobby shows "Auto-targeting AI: ON" when ready. If the phone cannot run it, the game falls back to markers only.

## What was new in V3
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
- Auto-detect cannot tell *which* enemy it is by looking alone (see "Who gets hit?"). Anyone in front of the camera who is not your colour counts as a target, including a teacher or bystander. Detection speed depends on the phone; older phones may lock on a little late.
- A marker is only detected if it faces the camera, is lit and is large enough in the image. Glare, folds and strong backlight hide it.
- Tested here with a simulated camera and a scripted server match; please also try it on real phones before a big game.
