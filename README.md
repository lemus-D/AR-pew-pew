# AR-pew-pew

A mobile web AR laser-tag shooter. Your phone's camera is the scope: a CoD-style HUD sits on top of the live camera view. Point the crosshair at an opponent and tap to fire.

## How to play

1. Everyone opens the game on their phone (it must be served over **HTTPS**, since iOS only gives camera access to secure pages).
2. One player taps **Host game** and shares the 4-letter room code or the invite link.
3. Everyone else enters the code and taps **Join**.
4. Each player picks their **shirt color** (and team, in Teams mode). The host picks the mode and kill limit, then starts the match.
5. Aim the crosshair at an opponent and tap anywhere to shoot.

| | |
|---|---|
| Modes | 1v1, Free-for-all, Teams (Alpha / Bravo, no friendly fire) |
| Health | 100 HP. Body shot 25, head shot (top 20% of the body box) 50. Regenerates after 4 s without taking damage |
| Weapon | 10-round magazine, tap to fire, reloads automatically when empty or with the **R** button |
| Getting hurt | Red flash on every hit, plus a red vignette that deepens as health drops and pulses when critical |
| Respawn | Only after **3 seconds** *and* when **no living opponent's camera can see you**. The death screen lists who is still spotting you |
| Solo practice | No network needed. Any person in view is a target dummy. Use it to test detection |

## How it works

- **Target detection**: TensorFlow.js COCO-SSD (`lite_mobilenet_v2`) finds people in the camera feed, on the device.
- **Who got hit**: in 1v1, any person in view is your opponent. With more players, the game matches the torso color of the person in the crosshair to the shirt colors players declared in the lobby. In Teams mode that is also how teammates are recognised (blue brackets, no damage).
- **Networking**: PeerJS (WebRTC). The host phone is authoritative for health, kills and respawns. The free public PeerJS broker is used only to set up the connection. On the same WiFi, traffic then usually goes directly between the phones. Bluetooth isn't possible: browsers (and iOS Safari in particular) can't make phone-to-phone Bluetooth connections.
- **Visibility for respawn**: every phone reports about 4 times a second which players its camera currently sees. The host lets a dead player respawn only when no living opponent has reported seeing them in the last 1.5 s.

## Running it

It's a static site with no build step. Libraries are vendored in `vendor/`. The detection model downloads from `storage.googleapis.com` on first use.

- **Any HTTPS static host** works, e.g. GitHub Pages or Netlify.
- **Local dev**: `python3 -m http.server 8080` and open `http://localhost:8080` (localhost counts as secure on desktop). To use phones on your LAN you still need HTTPS, e.g. through a tunnel.
- **Own PeerJS broker** (optional): `npx peerjs --port 9000`, then add `?peerHost=<host>&peerPort=9000&peerSecure=0` to the URL.
- `?nomodel=1` skips loading the detection model (for testing).

## Known limitations

- Shirt-color matching depends on lighting. Use clearly different, solid colors. Opponents wearing the same color can't be told apart, and the lobby warns about this.
- Any person in view can be detected, including bystanders. In 1v1 they count as your opponent.
- Hits are based on what the shooter's camera sees. There is no line-of-sight or range check beyond what the camera can detect.
- If the host leaves, the match ends.
