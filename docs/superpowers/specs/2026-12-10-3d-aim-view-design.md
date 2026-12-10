# 3D aiming view near the green — design (approved 2026-12-10)

## Why
Chips and pitches are hard to picture from the overhead map. Near the green the player wants to see
the shot as they would stand behind the ball: flag, green, bunkers, depth. (The engine's greens are
flat, so no slopes; real-course data with elevation is the long-term goal and would add them.)

## What
- **When:** the ball is within **20 yd of the green's edge** and not on the green (putting stays
  automatic). Range is one constant, `AIM3D_RANGE = 20`.
- **Switching (builder's call, see below):** after a shot the overhead map with the strokes-gained
  map shows as today; the 3D view takes over once the player picks a club. A button switches between
  them for this shot: "Map" in 3D, "3D view" on the map. The choice resets every stroke.
- **Camera:** behind the ball: 8 yd back along the pin line, 6 yd up, looking at the ground halfway
  to the pin (changed from 5 yd back, 1.7 yd up at the pin after screen checks: lower, the green read
  as a sliver and a tap near the pin moved the aim ~1 yd per pixel). Aim marks draw over every surface.
  The flag is scaled up to stay readable, as in the shot camera. Static; renders on demand.
- **Aiming:** tap the ground to set the aim (same `aim` as the map). Taps above the horizon do
  nothing. Drawn on the ground: aim mark, a dashed line from the ball, the carry ring of the picked
  club and swing (same radius as the map's ring). Wind chip stays as on the map. "To mark" etc. update
  as now.
- **Fallback:** no WebGL, or the 3D chunk fails, or the shot camera turned itself off as too slow this
  session → the map, as today.
- **Not in v1 (builder's call):** strokes-gained shading on the 3D ground; it stays on the map, one
  tap away.

## Approaches considered
1. **Separate static `AimView` sharing `buildScene` (chosen):** small, testable, no coupling to the
   animated shot camera's clock.
2. Reuse `ShotViewer` in a "hold" mode with tap handling: one renderer, but tangles aiming into the
   playback state machine and its slow-frame judge.
3. Fake 3D in SVG (perspective transform of the map): cheap, but looks wrong and breaks with real
   terrain later.

## Builder's calls (marked)
- 3D appears once a club is picked, so the after-shot strokes-gained map (which the player asked to
  "always show") is still seen first.
- No SG shading in 3D in v1.
