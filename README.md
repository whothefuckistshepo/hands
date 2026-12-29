# HANDS!

**Live Playable Link**: https://whothefuckistshepo.github.io/hands/

An authentic full-screen 16:9 arcade **Red Hands** reflex & mind-game reimagined for **Web, Mobile Landscape PWA, and free serverless Room-Code Online PvP** — built from the original extracted pixel-art sprites, `PerfectDOSVGA437` font, and all 8 audio clips from my university Unity game (`Hands! v2` / `Big Slap`).

## Game Design & Diegetic Readability

- **Zero Floating Orbs, Zero Bordered Buttons**: Every piece of combat state is read directly through the pixel hands themselves — Attacker posture (elevated, slightly larger, forward coiled sway) vs Defender stance (calmer, slightly lower & cooler tint), a crisp white pixel **fingertip gleam** on real slap commitment, progressive **Red Hands** crimson flush, pixel sweat drops on Bait, and a whisper-thin 3px bottom horizon tension bar.
- **Balanced 2-Layer Telegraph + Hold-to-Coil Mind-Game**:
  - **Quick Slap (`315ms`)**: `115ms` gather pullback (identical to Fake!) followed by a `200ms` committed stretch + fingertip gleam — fair & reactable for a focused defender.
  - **Fake**: Identical `115ms` gather into a stiff upward tilt-twitch (no gleam, max 3 consecutive fakes) — catches jumpy defenders with a **`650ms` BAITED Flinch** lockout!
  - **Coil & Snap (`215ms`)**: Hold Attack (`F`/`J` on desktop, Pull-Back & Hold on mobile) to visibly draw back and tremble with stored tension (synced live in Online PvP!). Release at any moment for a fast `215ms` Snap Slap — or flick/press Fake to cancel! Breaks defensive turtles while still leaving a skill-reactable / Perfect-Dodgeable window (over-holding >`1.1s` cramps & flips turn).
  - **Perfect Dodge & Counter-Smack**: Dodging in the final `105ms` grants `0ms` cooldown + `3.5s` Enraged **Counter-Smack** (`1.35×` speed + whip crack + breaks opponent cooldown).
- **Strict 16:9 Full-Screen Landscape Everywhere**: Desktop and Mobile Landscape share the exact same 16:9 proportions and presentation (phones held vertically get a clean rotate-to-landscape guard).
- **Free Serverless Room-Code Online 1v1**: Powered by **PeerJS** WebRTC + `BroadcastChannel` fallback, 4-letter Room Code hosting/joining (`?room=XXXX` auto-join), live RTT ping, live `COIL_START` sync, and a Defender-Fair Reflex Protocol.

## Controls

| Move | Desktop (Left / P1) | Desktop (Right / P2) | Mobile Landscape (Swipes) |
| :--- | :--- | :--- | :--- |
| **Quick Slap** | Tap `F` | Tap `J` | Swipe **forward** (`→` / `←`) |
| **Coil & Snap** | **Hold `F`**, release to snap | **Hold `J`**, release to snap | **Pull back & hold**, release or whip forward |
| **Fake / Coil Cancel** | `S` | `L` | Quick flick **up / down** |
| **Dodge** | `D` | `K` | **Tap your side** or swipe **back** |
| **Rematch / Mute / Menu** | `V` or `Space` / `M` / `Esc` | — | Top HUD / Rematch |

## Development

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```
