import { loadCourse, settingsCourse } from '../course/course'
import type { PlayerProfile } from '../engine/player'
import { newRound } from '../engine/round'
import { loadSettings, saveActiveRound } from '../storage'

/** A random 32-bit round seed. */
export const newSeed = (): number => Math.floor(Math.random() * 2 ** 32)

/** Starts and saves a fresh round with a random 32-bit seed, on the course and in the mode from settings. */
export function startRound(profile: PlayerProfile, seed: number = newSeed()): void {
  const settings = loadSettings()
  saveActiveRound(newRound(loadCourse(settingsCourse(settings.course)), { ...profile, mode: settings.mode }, seed, Date.now(), { wind: settings.wind }))
}
