// Look values from docs/superpowers/specs/2026-12-08-shot-camera-look.html (the "combo" style).
export const COLORS = {
  skyTop: '#5aa9e6',
  skyBottom: '#dff1fb',
  fog: '#dceff7',
  rough: '#4f8f36',
  deepRough: '#3f7a2c',
  fairway: '#76bd4a',
  fairwayStripe: '#69af41',
  tee: '#7cc456',
  fringe: '#7cc456',
  green: '#8fd667',
  sand: '#f3e2b0',
  water: '#4aa6e0',
  trunk: '#7a5232',
  trees: ['#2f7d3a', '#3b8f45', '#367f3a'],
  stake: '#ffffff',
  pole: '#f5f5f5',
  flag: '#d8342c',
  cup: '#1a1a1a',
  trail: '#fff7c2',
  hemiSky: '#eaf6ff',
  hemiGround: '#4a6a35',
  sun: '#fff4dc',
} as const

export const FOG = { near: 160, far: 420 }
export const HEMI_INTENSITY = 0.9
export const SUN_INTENSITY = 2.2
export const FOV = 55
/** True golf-ball radius in yards (1.68 in diameter). */
export const BALL_R = 0.84 / 36
export const BALL_MIN_PX = 3.5
export const FLAG_H = 2.4
export const FLAG_MIN_PX = 28
/** Vertical gap between stacked surface layers, yards. */
export const LAYER_GAP = 0.02
export const YARDS_PER_TREE_AREA = 120
export const STAKE_SPACING = 15
