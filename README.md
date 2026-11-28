# Canopy: Above the Rot

A **First-Person 3D WebGL (Three.js)** treetop survival game (with instant toggle to **Close 3D Chase** and **Elevated 3D Canopy** views via `🎥` / `V`) built for **Android Tablets** (via Capacitor) with **Single-Player**, **LAN Wi-Fi Co-op**, and **Internet Cross-Play via 6-character Room Codes**.

## Premise & Core Loop

Zombies have overrun the forest floor and lower branches. You survive high in the canopy anchored by the **Mother Tree** — a colossal 3-tier redwood home base (`16m` Arrival Docks, `26m` Main Living Deck, `36m` Launch Crown) surrounded by smaller resource trees:

- **1–9 Inventory & Block Hotbar (OtterCraft Style)**: Press `1–9` (or scroll wheel / tap on tablet) to switch seamlessly between Hands/Spear (`1`), walkable 3D **Wood Platform Blocks** (`2`), **Canopy Barricades** (`3`), **Rope Bridges** (`4`), **Downhill Ziplines** (`5`), **Hang Glider / Launch Perch** (`6`), **Noise Decoy** (`7`), **Food** (`8`), and **Water / Medkit** (`9`).
- **Simple Controls**: On PC, click to aim (Pointer Lock), `WASD` move, `Space` jump/glide, `Left-Click` gather/break/shove, `Right-Click` (or `E`) place/use, `C` craft, `V` switch camera (`Roblox 3rd-Person` ↔ `First-Person` ↔ `Overview`), `Esc` menu. Touch controls appear automatically on Android tablets (or toggle via `📱`).
- **Rope Bridges**: Safe two-way links between nearby canopies of similar height.
- **Downhill Ziplines**: Fast one-way transit from elevated platforms (especially the Mother Tree's `36m` Launch Crown) down to smaller resource trees.
- **Crafted Hang Glider**: Scavenge **Ripstop Tarp** from risky low-canopy ruin trees, build the **Glider Rigging Loft**, craft your glider, and soar across wide forest gaps using wind and golden **Thermal Updrafts**.
- **Lower-Canopy Danger**: Low-elevation ruin trees hold the rarest salvage (Tarp, Steel Cable, Canned Rations) and are patrolled by **Branch Crawlers**. Use **Stealth Crouch**, **Noise Decoys**, **Branch Spears**, and **Safety Grapples** to survive!

## Running Locally (Solo & LAN Co-op)

```bash
npm install
npm run dev
```

This starts:
- **Co-op Server**: `ws://localhost:8787` (plus prints your LAN Wi-Fi IPv4 URL, e.g., `ws://192.168.1.50:8787`, for tablets on the same Wi-Fi!)
- **Client App**: `http://localhost:5173` (bound to `0.0.0.0`, so tablets on the same Wi-Fi can open it directly in Chrome too!)

### Playing Co-op via Room Codes
1. **LAN Mode (Same Wi-Fi)**: One player runs `npm run dev` (or `npm run start -w @canopy/server`), clicks **Host Room**, and shares the generated 6-character code (e.g., `K7M-4PX`) + LAN Server Address (`ws://<HOST-IP>:8787`).
2. **Cross-Play Mode (Internet)**: Deploy `packages/server` to any Node.js host (Render, Fly.io, Railway, etc.) and enter `wss://<your-server-domain>` in the Server Address field. Android tablets, iPads, and PCs can then join the exact same world using the 6-character Room Code!

## Play Offline (PWA, Android Tablet `.apk`, & Windows `.exe`)

### 1. Instant Offline PWA (Android Tablets & Browsers)
Open **[https://bigafrizz.github.io/Canopy-Above-the-Rot/](https://bigafrizz.github.io/Canopy-Above-the-Rot/)** once while online, then tap **"📲 Install Offline App"** in the Lobby (or Chrome's **Add to Home Screen**).
- A build-generated Service Worker (`sw.js`) pre-caches the full 3D game, icons, and procedural Web Audio synth so Single-Player works completely offline.
- Whenever a new commit is pushed to `main`, GitHub Actions auto-deploys the updated PWA and players see a one-tap **"✨ Update & Reload"** banner the next time they are online.

### 2. Android Tablet `.apk` (Capacitor)
The Android project lives in `packages/client/android/` and is preconfigured for:
- `sensorLandscape` tablet orientation lock
- Immersive sticky fullscreen + keep-screen-on
- Cleartext LAN WebSocket support alongside `wss://` Cross-Play

Build a fresh offline Android `.apk` locally (requires Android SDK + JDK 21):
```bash
npm run build:apk
```
Output: `release/Canopy-Above-the-Rot-Android.apk` (also sync web assets only with `npm run cap:sync`).

### 3. Portable Windows `.exe` (Electron + Built-In LAN Server)
Build a self-contained portable Windows executable with a one-click built-in LAN Co-op Server (so tablets on the same Wi-Fi can join without running a terminal):
```bash
npm run build:exe
```
Output: `release/Canopy-Above-the-Rot-Windows.exe`

---

## Live Updates & Publishing Releases

Both the `.apk` and `.exe` check `https://api.github.com/repos/bigafrizz/Canopy-Above-the-Rot/releases/latest` whenever online (failing silently offline) and surface a one-click update banner when a newer SemVer release is published.

To bump the version across all packages + Android `build.gradle` and publish a new GitHub Release with attached `.apk` and `.exe` binaries:
```bash
npm run version:bump -- 0.2.0
git add -A && git commit -m "chore(release): bump version to v0.2.0"
git tag v0.2.0
git push origin main --tags
```

- Pushing to `main` runs **CI & Live PWA Deploy** (`.github/workflows/ci-and-pages.yml`).
- Pushing a `v*.*.*` tag runs **Publish Release Binaries** (`.github/workflows/release-builds.yml`) to build and publish both `Canopy-Above-the-Rot-Android.apk` and `Canopy-Above-the-Rot-Windows.exe` to GitHub Releases.

## Verification Commands

```bash
npm run typecheck
npm run test
npm run build
```
