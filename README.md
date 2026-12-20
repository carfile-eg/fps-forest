# غابة الخنادق — FPS prototype (mobile browser)

Three.js FPS prototype for Farouk. Runs in an Android Chrome browser, landscape.

## Controls
- Left thumb: virtual joystick (move). Any drag elsewhere: look around.
- Fire button (red), reload, ADS/scope, three weapon slots (right side).
- Desktop: WASD + mouse drag, click to fire, R reload, 1/2/3 weapons.

## Current state (stage 1+)
- Forest map (~430 instanced trees), zigzag trench network (1.75 m deep), sandbags, crates, barrels, rocks.
- First-person, head bob, camera shake, sun shadows, fog, dust, distant war ambience.
- 3 weapons with distinct RPM / recoil / sound / reload; ballistics with travel time, gravity drop and tracers.
- Hit zones with fixed damage: enemy HP 100.
  - normal weapons: head 50 (2 shots) / body 34 (3) / legs 25 (4)
  - sniper: head 150 / body 120 (1 shot) / legs 50 (2)
- 8 enemy bots: patrol, detect at 46 m, aim delay, low accuracy, burst fire, death + respawn.
- Blood, dust impacts, decals, shell ejection, damage vignette.
- Audio: real CC0 firearm recordings (OpenGameArt), CC0 footsteps, CC0 explosion, synthesized reload clicks.

## Files
- `index.html` UI/HUD/controls · `game.js` player + loop + input · `world.js` terrain/forest/props/collision
- `combat.js` weapons, bullets, bots · `effects.js` particles/tracers/decals · `audio.js` WebAudio engine
- `tex/` ambientCG CC0 textures (grass, bark, rock) · `audio/` CC0 ogg sounds · `three.module.min.js` r160

## Architecture note
Game state (player, bots, bullets) is kept separate from rendering so a server-authoritative
logic layer (LAN / online multiplayer) can be added later without rewriting the game.

## Backlog (in priority order agreed with the user)
1. Third-person camera toggle.
2. Real GLB models: soldier + weapons (Quaternius / Poly Haven, CC0) + better lighting/shadows/PBR.
3. Bigger map, varied terrain (hills, river, waterfall, desert), buildings (warehouses, wood, brick, stairs).
4. In-game settings (button layout, size, touch sensitivity, hide buttons) like PUBG.
5. Squad bots on the player's team; revive.
6. Loot, inventory, health items.
7. Vehicles (car, motorcycle).
8. Parachute drop, safe zone, missions/events/lobby.
9. LAN multiplayer (4 players first, up to 10 if perf allows); small map without bots.
