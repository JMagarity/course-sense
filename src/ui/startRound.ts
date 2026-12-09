import { loadCourse } from '../course/course'
import type { PlayerProfile } from '../engine/player'
import { newRound } from '../engine/round'
import { loadSettings, saveActiveRound } from '../storage'

/** Starts and saves a fresh round with a random 32-bit seed, in the mode from settings. */
export function startRound(profile: PlayerProfile, seed: number = Math.floor(Math.random() * 2 ** 32)): void {
  const settings = loadSettings()
  saveActiveRound(newRound(loadCourse(), { ...profile, mode: settings.mode }, seed, Date.now(), { wind: settings.wind }))
}
