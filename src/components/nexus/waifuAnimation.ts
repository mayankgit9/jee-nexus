// waifuAnimation — full-body 2D choreography engine for Practice with Makima.
//
// The art is flat illustration (no Live2D/skeletal assets), so the "rig" is a
// warp-field: named control regions (head, hair, torso, hips, skirt/hem)
// deform through mesh-strip warping, driven by keyframed pose tracks with
// anticipation, overshoot and follow-through. Each response (correct, wrong,
// teach, thinking, streak dance, celebration, poke) is a distinct
// choreographed sequence sampled by the stage's state machine.

export interface BodyPose {
  x: number        // whole-body horizontal offset, fraction of height
  y: number        // whole-body vertical offset (negative = up), fraction of height
  rot: number      // whole-body lean, radians-ish factor
  scaleX: number
  scaleY: number
  headTilt: number // extra head-region tilt
  torsoBend: number
  hipSway: number
  hairLag: number  // secondary-motion phase/amplitude for hair region
  skirtFlare: number
  armLift: number  // upper-body width lift illusion
}

export const REST_POSE: BodyPose = {
  x: 0, y: 0, rot: 0, scaleX: 1, scaleY: 1,
  headTilt: 0, torsoBend: 0, hipSway: 0, hairLag: 0, skirtFlare: 0, armLift: 0,
}

type Key = [number, Partial<BodyPose>] // [time 0..1, pose]
export interface AnimTrack { duration: number; loop?: boolean; keys: Key[] }

const easeInOut = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
const easeOutBack = (t: number) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2) }

export function sampleTrack(track: AnimTrack, elapsed: number): BodyPose {
  const t = track.loop
    ? (elapsed % track.duration) / track.duration
    : Math.min(1, elapsed / track.duration)
  const keys = track.keys
  let a = keys[0], b = keys[keys.length - 1]
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i][0] && t <= keys[i + 1][0]) { a = keys[i]; b = keys[i + 1]; break }
  }
  const span = Math.max(1e-6, b[0] - a[0])
  const local = Math.min(1, Math.max(0, (t - a[0]) / span))
  const e = local < 0.5 ? easeInOut(local) : Math.min(1.08, easeOutBack(local))
  const pose = { ...REST_POSE }
  for (const k of Object.keys(pose) as (keyof BodyPose)[]) {
    const va = a[1][k] ?? REST_POSE[k]
    const vb = b[1][k] ?? REST_POSE[k]
    pose[k] = va + (vb - va) * e
  }
  return pose
}

export const TRACKS: Record<string, AnimTrack> = {
  // Entrance: hop in from the side with overshoot settle.
  entrance: { duration: 0.95, keys: [
    [0, { x: -0.34, y: -0.05, rot: -0.1, scaleX: 0.92, scaleY: 1.05 }],
    [0.45, { x: 0.02, y: -0.075, rot: 0.04, scaleX: 0.96, scaleY: 1.06, hairLag: 1, skirtFlare: 0.6 }],
    [0.68, { x: 0, y: 0.012, scaleX: 1.07, scaleY: 0.9, hairLag: 0.6 }],
    [0.85, { y: -0.02, scaleX: 0.98, scaleY: 1.03 }],
    [1, {}],
  ]},
  // Correct: anticipation crouch -> joyful jump + twirl illusion -> landing squash -> happy bounces.
  correct: { duration: 1.7, keys: [
    [0, {}],
    [0.14, { y: 0.035, scaleX: 1.1, scaleY: 0.86, torsoBend: 0.5, armLift: -0.4 }],
    [0.34, { y: -0.21, scaleX: 0.88, scaleY: 1.14, rot: 0.16, headTilt: 0.7, armLift: 1, hairLag: 1.4, skirtFlare: 1 }],
    [0.52, { y: -0.16, x: 0.05, scaleX: 0.6, scaleY: 1.1, rot: -0.2, armLift: 1, hairLag: 1.8, skirtFlare: 1.2 }],
    [0.68, { y: 0.02, scaleX: 1.13, scaleY: 0.85, hairLag: 0.8, skirtFlare: 0.5 }],
    [0.82, { y: -0.065, scaleX: 0.96, scaleY: 1.05, headTilt: 0.4, armLift: 0.5 }],
    [0.93, { y: 0.008, scaleX: 1.04, scaleY: 0.96 }],
    [1, {}],
  ]},
  // Wrong: recoil, head/body shake, droop slump, slow recover.
  wrong: { duration: 1.9, keys: [
    [0, {}],
    [0.08, { x: -0.095, y: -0.02, rot: -0.17, scaleX: 0.9, scaleY: 1.08, headTilt: -1.3, hairLag: 1.6 }],
    [0.2, { x: 0.085, rot: 0.15, headTilt: 1.4, hairLag: 1.8 }],
    [0.32, { x: -0.075, rot: -0.13, headTilt: -1.4, hairLag: 1.8 }],
    [0.44, { x: 0.055, rot: 0.1, headTilt: 1.1, hairLag: 1.3 }],
    [0.56, { x: -0.03, y: 0.03, rot: -0.06, headTilt: -0.7 }],
    [0.72, { y: 0.075, scaleX: 1.09, scaleY: 0.84, torsoBend: 1.3, headTilt: 0.8, armLift: -0.9 }],
    [0.88, { y: 0.045, scaleY: 0.92, torsoBend: 0.8, headTilt: 0.45 }],
    [1, {}],
  ]},
  // Teach/hint: lean in toward the question, nodding explanation, point illusion.
  teach: { duration: 1.6, loop: true, keys: [
    [0, { x: 0.03, rot: 0.06, torsoBend: 0.35, headTilt: 0.25, armLift: 0.55 }],
    [0.25, { x: 0.045, y: 0.012, rot: 0.08, torsoBend: 0.5, headTilt: 0.55, armLift: 0.8 }],
    [0.5, { x: 0.03, rot: 0.05, torsoBend: 0.3, headTilt: 0.1, armLift: 0.55 }],
    [0.75, { x: 0.05, y: 0.014, rot: 0.09, torsoBend: 0.55, headTilt: 0.6, armLift: 0.9 }],
    [1, { x: 0.03, rot: 0.06, torsoBend: 0.35, headTilt: 0.25, armLift: 0.55 }],
  ]},
  // Thinking: curious tilt, attentive bounce, look-around.
  thinking: { duration: 2.4, loop: true, keys: [
    [0, { headTilt: 0.55, rot: 0.035, hipSway: 0.4 }],
    [0.3, { x: 0.022, y: -0.032, headTilt: 0.95, rot: 0.05, hipSway: 0.7, hairLag: 0.5 }],
    [0.55, { headTilt: -0.5, rot: -0.04, hipSway: -0.5 }],
    [0.8, { x: -0.022, y: -0.028, headTilt: -0.9, rot: -0.05, hipSway: -0.7, hairLag: 0.5 }],
    [1, { headTilt: 0.55, rot: 0.035, hipSway: 0.4 }],
  ]},
  // Streak dance: side-step bounce + twirl, loops faster at higher tiers (stage scales time).
  dance: { duration: 1.15, loop: true, keys: [
    [0, { x: -0.05, y: 0.015, rot: -0.09, scaleX: 1.06, scaleY: 0.94, hipSway: -1, armLift: 0.4, skirtFlare: 0.7 }],
    [0.25, { x: 0, y: -0.07, rot: 0, scaleX: 0.92, scaleY: 1.09, armLift: 1, hairLag: 1.3, skirtFlare: 1.1 }],
    [0.5, { x: 0.05, y: 0.015, rot: 0.09, scaleX: 1.06, scaleY: 0.94, hipSway: 1, armLift: 0.4, skirtFlare: 0.7 }],
    [0.75, { x: 0, y: -0.075, scaleX: 0.62, scaleY: 1.1, armLift: 1, hairLag: 1.6, skirtFlare: 1.3 }],
    [1, { x: -0.05, y: 0.015, rot: -0.09, scaleX: 1.06, scaleY: 0.94, hipSway: -1, armLift: 0.4, skirtFlare: 0.7 }],
  ]},
  // Celebration: repeated jumps + bow, loops for summary screen.
  celebrate: { duration: 2.2, loop: true, keys: [
    [0, { y: 0.03, scaleX: 1.09, scaleY: 0.88 }],
    [0.18, { y: -0.15, scaleX: 0.9, scaleY: 1.13, armLift: 1, hairLag: 1.4, skirtFlare: 1 }],
    [0.36, { y: 0.02, scaleX: 1.11, scaleY: 0.87 }],
    [0.52, { y: -0.12, x: 0.03, scaleX: 0.7, scaleY: 1.1, armLift: 1, hairLag: 1.6, skirtFlare: 1.2 }],
    [0.68, { y: 0.025, scaleX: 1.08, scaleY: 0.9 }],
    [0.85, { y: 0.05, torsoBend: 1, headTilt: 0.6, scaleY: 0.92, armLift: -0.3 }],
    [1, { y: 0.03, scaleX: 1.09, scaleY: 0.88 }],
  ]},
  // Finale dance (session summary): original choreographed routine —
  // side-steps, hip sway, twirl illusions, a big jump, bow finale. Loops.
  // Squash/stretch kept gentle (scaleX 0.8–1.04, scaleY 0.96–1.07): the
  // earlier 0.58 twirl / 1.15 stretch keys read as a distorted thin sliver,
  // especially with sampleTrack's easeOutBack overshoot on top.
  finaleDance: { duration: 6.4, loop: true, keys: [
    [0, { x: -0.06, y: 0.014, rot: -0.07, scaleX: 1.04, scaleY: 0.96, headTilt: -0.45, hipSway: -0.8, armLift: 0.35, skirtFlare: 0.55 }],
    [0.1, { x: -0.02, y: -0.06, rot: -0.02, scaleX: 0.95, scaleY: 1.05, headTilt: 0.3, hipSway: -0.3, armLift: 0.8, hairLag: 0.9, skirtFlare: 0.85 }],
    [0.2, { x: 0.06, y: 0.014, rot: 0.07, scaleX: 1.04, scaleY: 0.96, headTilt: 0.45, hipSway: 0.8, armLift: 0.35, skirtFlare: 0.55 }],
    [0.3, { x: 0.02, y: -0.07, rot: 0.02, scaleX: 0.8, scaleY: 1.06, headTilt: -0.4, hipSway: 0.3, armLift: 0.8, hairLag: 1.1, skirtFlare: 0.95 }],
    [0.4, { x: -0.05, y: 0.01, rot: -0.08, scaleX: 1.04, scaleY: 0.96, headTilt: -0.55, hipSway: -0.8, armLift: 0.4, skirtFlare: 0.6 }],
    [0.5, { x: 0, y: -0.11, rot: 0, scaleX: 0.93, scaleY: 1.07, headTilt: 0.5, armLift: 0.95, hairLag: 1.2, skirtFlare: 0.9 }],
    [0.6, { x: 0.05, y: 0.014, rot: 0.08, scaleX: 1.04, scaleY: 0.96, headTilt: 0.55, hipSway: 0.8, armLift: 0.4, skirtFlare: 0.6 }],
    [0.7, { x: 0, y: -0.075, rot: -0.03, scaleX: 0.8, scaleY: 1.06, headTilt: -0.45, hipSway: -0.25, armLift: 0.8, hairLag: 1.1, skirtFlare: 0.95 }],
    [0.8, { x: -0.035, y: 0.008, rot: -0.06, scaleX: 1.03, scaleY: 0.97, headTilt: -0.4, hipSway: -0.65, armLift: 0.5, skirtFlare: 0.55 }],
    [0.9, { x: 0, y: 0.04, rot: 0.015, scaleX: 1.02, scaleY: 0.95, torsoBend: 0.9, headTilt: 0.65, armLift: -0.3 }],
    [1, { x: -0.06, y: 0.014, rot: -0.07, scaleX: 1.04, scaleY: 0.96, headTilt: -0.45, hipSway: -0.8, armLift: 0.35, skirtFlare: 0.55 }],
  ]},

  // Grading: anticipation crouch + eager lean while server grades.
  grading: { duration: 0.85, loop: true, keys: [
    [0, { y: 0.028, scaleX: 1.08, scaleY: 0.9, torsoBend: 0.5, headTilt: 0.4 }],
    [0.45, { x: 0.03, y: -0.035, rot: 0.07, scaleX: 0.95, scaleY: 1.06, headTilt: 0.75, armLift: 0.7, hairLag: 0.9 }],
    [1, { y: 0.028, scaleX: 1.08, scaleY: 0.9, torsoBend: 0.5, headTilt: 0.4 }],
  ]},
  // Poke: surprised hop + giggle shake.
  poke: { duration: 0.9, keys: [
    [0, {}],
    [0.16, { y: -0.13, scaleX: 0.9, scaleY: 1.11, headTilt: 0.8, armLift: 0.9, hairLag: 1.3 }],
    [0.36, { y: 0.02, x: -0.04, rot: -0.06, scaleX: 1.08, scaleY: 0.92 }],
    [0.52, { x: 0.036, rot: 0.05, headTilt: -0.6 }],
    [0.68, { x: -0.014, rot: -0.04, headTilt: 0.45 }],
    [0.84, { y: -0.02, scaleY: 1.04 }],
    [1, {}],
  ]},
}
