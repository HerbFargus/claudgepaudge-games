# Driftfield (web)

The browser version of Driftfield: an original vector-style space shooter. Fly with inertia,
split drifting rocks into dust, and carve down a boss every third wave (Grump Rock, Space Jelly,
Space Cat, Mothership, Space Cow). Each boss is split into 8 chunks: 6 hits crack one until
it snaps off (shots into a gap count toward the nearest chunk), and 6 chunks gone kills it. Ported from the Godot project in `../driftfield`, which is
kept as the reference; new gameplay work happens here.

No build step and no assets: shapes are drawn in code, sounds are synthesized, and the glow is
three WebGL2 shaders. Open `index.html` over HTTP (or the published artifact) to play.

    python -m http.server 8765 --directory driftfield-web

Controls: A/D or Left/Right rotate, W/Up thrust, Space/Ctrl/J/Z fire, Shift/E/K/X shield,
P or Esc pause, Enter select. Gamepads use the standard layout. F1 lists the keys the game
receives (for spotting keyboard ghosting).

## Testing

    node tools/selftest.js                 # 4 min autopilot game, prints stats
    node tools/selftest.js --reckless      # autopilot that dies: tests game over
    node tools/selftest.js --wave=15       # start on a boss wave

In the browser: `?autopilot`, `?wave=N`, `?selftest[&reckless]`; `window.driftfield` exposes
`{game, screen, input}` in the dev console.

## Layout

- `js/vec.js`: vector, colour and maths helpers (mirroring Godot's)
- `js/entities.js`, `js/boss.js`: ship, rocks, bullets, seeker, bosses
- `js/game.js`: game state, menus, collisions and all drawing (no browser APIs, so it runs in Node)
- `js/screen.js`: WebGL2 phosphor trails, bloom and composite; plain canvas fallback
- `js/sfx.js`, `js/input.js`, `js/main.js`: Web Audio, keyboard/gamepad, boot and frame loop
