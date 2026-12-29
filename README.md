# HANDS!

An arcade Red Hands reflex & mind-game reimagined for **Web, Mobile PWA, and free serverless Room-Code Online PvP** — built from the original extracted pixel-art sprites, audio clips, and comic-pop poster energy of my university Unity game (`Hands! v2` / `Big Slap`).

## What's Inside

- **Fixed 60Hz Deterministic Core (`src/engine/`)**
  - Tuned, human-reactable frame data: `SLAP` (`260ms` to impact, sharing its first `120ms` pullback with `FAKE`!), `FAKE` (3-fake fatigue cap), `DODGE` (symmetric left/right distance + `520ms` cooldown), **`PERFECT DODGE`** (final `115ms` Just Defend window → `0ms` cooldown + `3.5s` Enraged), **`COUNTER-SMACK`** (`1.35×` hyper-speed whip-crack strike), **`BAITED!`** (`680ms` flinch lockout), and a **`4.5s` Tension Shot-Clock** (`HESITATED!` turn flip).
  - **All Original Unity Bugs Fixed**: symmetric Left/Right dodge distances, enforced dodge cooldown, working non-canceling screen shake + flash + hitstop + punch-zoom, clean Enraged expiry timer, wired boss-fight BGM + whip SFX, and dynamic score-momentum sky tint.
  - **3-Tier Adaptive AI (`CpuBrain.ts`)**: `Rookie`, `Brawler`, and `Boss` — adapts if you spam fakes, punishes cooldowns/flinches, and fishes for Perfect Dodges.
  - **Ruleset Modifiers**: Classic First to 5, First to 7, 1-Hit KO, optional **Butterfingers (-1 on Miss)**, and **2× Counter-Smack**.
- **Free Serverless Room-Code Online PvP (`src/net/`)**
  - Powered by **PeerJS** WebRTC (Google STUN) with **`BroadcastChannel`** fallback for instant same-browser 2-tab play — zero backend cost, ready for GitHub Pages / Netlify / Vercel.
  - 4-character Room Code hosting, 1-tap **Copy Code / Share Invite Link** (`?room=XXXX` auto-join), live RTT ping badge, and a **Defender-Fair Reflex Protocol** so high ping never causes unfair hits before the animation appears.
- **Mobile WebApp (PWA) & Tabletop 2P**
  - Installable offline PWA (`manifest.webmanifest`, `sw.js`, poster-inspired app icons).
  - Context-aware bottom thumb deck (`SLAP!` + `FAKE` while attacking → full-width `DODGE!` pad while defending) + direct canvas swipe gestures + optional haptics.
  - **Tabletop 2P Face-Off**: lay one phone flat between two friends with a 180° rotated top player arena & simultaneous multi-touch controls.

## Controls

| Action | Left / P1 | Right / P2 | Mobile / Touch |
| :--- | :--- | :--- | :--- |
| **Slap** | `F` | `J` | `SLAP!` button or swipe forward / tap canvas |
| **Dodge** | `D` | `K` | `DODGE!` button or swipe back |
| **Fake** | `S` | `L` | `FAKE` button or swipe up/down |
| **Rematch** | `V` / `Space` | `V` / `Space` | `REMATCH!` button |
| **Mute SFX / Menu** | `M` / `Esc` | — | Top HUD buttons |

## Development

```bash
npm install
npm run dev        # local dev server
npm run typecheck  # strict TypeScript check
npm test           # Vitest suite (engine, AI, and 120ms RTT online convergence)
npm run build      # production bundle in dist/
```

Deploy `dist/` to **GitHub Pages**, **Netlify**, or **Vercel** with zero server configuration.
