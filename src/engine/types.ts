export type Vec2 = { x: number; y: number }

export type Surface =
  | 'tee' | 'fairway' | 'rough' | 'deep_rough' | 'bunker'
  | 'green' | 'water' | 'ob' | 'trees'

/** `rule`: added from the course's rules file (OB between holes); it is kept last, so it wins over anything mapped beyond its line. */
export type Area = { surface: Surface; points: Vec2[]; rule?: true }

/**
 * As stored in the course JSON. Node (c, r) sits at origin + (c * cell, r * cell); arrays are row-major (r * cols + c).
 * `offset` is a BYTE offset into the bin; `length` is an ELEMENT count (Int16 or Uint8 elements).
 */
export type TerrainHeader = {
  origin: Vec2; cell: number; cols: number; rows: number
  heights: { offset: number; length: number }   // Int16 cm relative to the tee
  canopy?: { offset: number; length: number }   // Uint8, 0.25 m units
  teeElevationM: number
}

/** Decoded terrain: heights and canopy in yards, heights relative to the hole's tee. */
export type HoleTerrain = {
  origin: Vec2; cell: number; cols: number; rows: number
  heights: Float32Array
  canopy?: Float32Array
  teeElevationM: number
}

export type Hole = {
  number: number
  par: 3 | 4 | 5
  tee: Vec2
  pin: Vec2
  areas: Area[]
  bounds: { min: Vec2; max: Vec2 }
  /** Decision-feature tags (see FEATURE_TAGS in course/course.ts). */
  features?: string[]
  /** Real courses: the tee in the course's local yards and the turn (radians) that put tee-to-pin up. The app ignores it. */
  geo?: { tee: Vec2; theta: number }
  /** Real courses: terrain grid header as stored in the course JSON. */
  terrainHeader?: TerrainHeader
  /** Decoded terrain, attached at load time (see attachTerrain). */
  terrain?: HoleTerrain
}

export type Course = {
  name: string
  /** Real courses: the folder and file name the import used (courses/<slug>/, src/course/<slug>.json). */
  slug?: string
  /** Real courses: where the course is, e.g. "Horsham, PA" (from the place search). */
  location?: string
  holes: Hole[]
  /** Where a real course's data came from (e.g. 'OpenStreetMap'); absent on authored courses. */
  source?: string
  /** Credit the data's licence requires, shown with the course. */
  attribution?: string
  /** Real courses: the lat/lon that is (0, 0) in the course's local yards. The app ignores it. */
  geo?: { lat0: number; lon0: number }
  /** Real courses: the terrain bin next to the course, fetched only when the course is played. */
  terrainFile?: string
  /** Credit for the terrain data (e.g. the DEM product and year). */
  terrainSource?: string
}

export type ClubId =
  | 'D' | '3W' | '5W' | '4i' | '5i' | '6i' | '7i' | '8i' | '9i'
  | 'PW' | 'GW' | 'SW' | 'LW' | 'P'

export type Swing = 'full' | '3/4' | '1/2' | 'punch' | 'chip' | 'pitch' | 'lob'

export type ShotInput = { club: ClubId; swing: Swing; aim: Vec2 }

/** How a ball sits in the rough: up (near full distance, now and then a flyer), average, or down. */
export type RoughLie = 'up' | 'average' | 'down'

/** `lie` is set for a ball that came to rest in the rough; absent elsewhere and on older saves (average). */
export type BallState = { pos: Vec2; surface: Surface; lie?: RoughLie }

export type Mode = 'real' | 'learning'
