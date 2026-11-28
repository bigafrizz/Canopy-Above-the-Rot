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

## Android Tablet Packaging (Capacitor)

The Android project lives in `packages/client/android/` and is preconfigured for:
- `sensorLandscape` tablet orientation lock
- Immersive sticky fullscreen + keep-screen-on
- Cleartext LAN WebSocket support alongside `wss://` Cross-Play

To rebuild and sync web assets into the Android project:
```bash
npm run cap:sync
```

Then open `packages/client/android/` in Android Studio (or run `./gradlew assembleDebug` with an Android SDK installed) to generate your Android tablet `.apk`.

## Verification Commands

```bash
npm run typecheck
npm run test
npm run build
```
