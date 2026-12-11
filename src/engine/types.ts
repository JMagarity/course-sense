export type Vec2 = { x: number; y: number }

export type Surface =
  | 'tee' | 'fairway' | 'rough' | 'deep_rough' | 'bunker'
  | 'green' | 'water' | 'ob' | 'trees'

export type Area = { surface: Surface; points: Vec2[] }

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
}

export type Course = {
  name: string
  holes: Hole[]
  /** Where a real course's data came from (e.g. 'OpenStreetMap'); absent on authored courses. */
  source?: string
  /** Credit the data's licence requires, shown with the course. */
  attribution?: string
  /** Real courses: the lat/lon that is (0, 0) in the course's local yards. The app ignores it. */
  geo?: { lat0: number; lon0: number }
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
