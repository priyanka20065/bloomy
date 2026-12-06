/** Guided routines. Plain cues for gentle movement: no medical claims, no targets. Ids match ^[a-z0-9-]{1,40}$. */
export type RoutineCategory = 'walking' | 'yoga' | 'stretching' | 'beginner' | 'home' | 'relaxation'
export type RoutineIntensity = 'light' | 'moderate' | 'vigorous'
export interface Routine {
  id: string
  category: RoutineCategory
  title: string
  durationMin: number
  intensity: RoutineIntensity
  /** Gentle routines are the only ones suggested on low-energy days. */
  gentle: boolean
  steps: string[]
}
export const ROUTINE_CATEGORIES: { id: RoutineCategory; label: string }[] = [
  { id: 'walking', label: 'Walking' },
  { id: 'yoga', label: 'Yoga' },
  { id: 'stretching', label: 'Stretching' },
  { id: 'beginner', label: 'Beginner' },
  { id: 'home', label: 'Home' },
  { id: 'relaxation', label: 'Relaxation' },
]
export const ROUTINES: Routine[] = [
  { id: 'easy-stroll', category: 'walking', title: 'Easy stroll', durationMin: 10, intensity: 'light', gentle: true,
    steps: ['Step outside or walk around your home.', 'Walk at a pace where you could chat easily.', 'Let your arms swing and your shoulders drop.', 'Slow down for the last minute and take a deep breath.'] },
  { id: 'brisk-walk', category: 'walking', title: 'Brisk walk', durationMin: 20, intensity: 'moderate', gentle: false,
    steps: ['Warm up with two minutes of easy walking.', 'Pick up the pace a little. You can still talk, but not sing.', 'Keep your steps light and your chin up.', 'Ease back to a slow walk for the last two minutes.'] },
  { id: 'walk-and-breathe', category: 'walking', title: 'Walk and breathe', durationMin: 15, intensity: 'light', gentle: true,
    steps: ['Start with a relaxed walk.', 'Breathe in for four steps.', 'Breathe out for four steps.', 'Keep this rhythm for as long as it feels good.', 'Finish with a slow walk and a stretch.'] },
  { id: 'gentle-flow', category: 'yoga', title: 'Gentle yoga flow', durationMin: 15, intensity: 'light', gentle: true,
    steps: ['Sit comfortably and take five slow breaths.', 'Move through cat and cow on hands and knees.', 'Sink back into child pose and rest.', 'Come up to a gentle seated twist on each side.', 'Finish lying down with a few calm breaths.'] },
  { id: 'sun-salutation-lite', category: 'yoga', title: 'Easy sun salutation', durationMin: 12, intensity: 'moderate', gentle: false,
    steps: ['Stand tall and reach your arms up.', 'Fold forward with soft knees.', 'Step back to a plank or lower knees to the floor.', 'Press back to downward dog for three breaths.', 'Walk your feet forward and stand up slowly.', 'Repeat at your own pace.'] },
  { id: 'evening-yoga', category: 'yoga', title: 'Evening wind-down yoga', durationMin: 15, intensity: 'light', gentle: true,
    steps: ['Lie on your back and hug your knees.', 'Rock gently from side to side.', 'Let your knees fall to one side for a soft twist, then the other.', 'Stretch your legs up the wall or rest them on a cushion.', 'Rest and breathe slowly.'] },
  { id: 'neck-shoulders', category: 'stretching', title: 'Neck and shoulders release', durationMin: 5, intensity: 'light', gentle: true,
    steps: ['Sit tall and let your shoulders drop.', 'Tilt your ear toward one shoulder and hold for five breaths.', 'Switch sides.', 'Roll your shoulders back five times.', 'Reach your arms overhead and stretch tall.'] },
  { id: 'full-body-stretch', category: 'stretching', title: 'Full body stretch', durationMin: 10, intensity: 'light', gentle: true,
    steps: ['Reach up and stretch tall.', 'Fold forward and let your arms hang.', 'Step into a lunge stretch on each side.', 'Stretch your calves against a wall.', 'Open your chest by clasping your hands behind your back.'] },
  { id: 'hips-and-back', category: 'stretching', title: 'Hips and lower back', durationMin: 8, intensity: 'light', gentle: true,
    steps: ['Lie on your back with your knees bent.', 'Hug one knee in, then the other.', 'Cross one ankle over the opposite knee and ease the stretch.', 'Switch sides.', 'Rest with both knees to your chest.'] },
  { id: 'first-steps', category: 'beginner', title: 'First steps workout', durationMin: 10, intensity: 'light', gentle: true,
    steps: ['March in place for one minute.', 'Do five easy squats to a chair.', 'Push against a wall five times.', 'March in place again.', 'Repeat once if you like, then stretch.'] },
  { id: 'beginner-circuit', category: 'beginner', title: 'Beginner circuit', durationMin: 15, intensity: 'moderate', gentle: false,
    steps: ['March in place to warm up.', 'Do eight bodyweight squats.', 'Do eight wall or knee push-ups.', 'Step side to side for one minute.', 'Rest for thirty seconds, then repeat the round.', 'Cool down with slow breaths.'] },
  { id: 'low-impact-cardio', category: 'beginner', title: 'Low-impact cardio', durationMin: 15, intensity: 'moderate', gentle: false,
    steps: ['Step side to side with a gentle arm swing.', 'Add knee lifts, one leg at a time.', 'Reach overhead as you step out wide.', 'Take a short rest and sip some water.', 'Repeat at a pace that feels good.'] },
  { id: 'living-room-moves', category: 'home', title: 'Living room moves', durationMin: 12, intensity: 'moderate', gentle: false,
    steps: ['Put on a song you love.', 'Dance or sway freely for three minutes.', 'Do ten gentle squats.', 'Do ten calf raises holding a chair.', 'Cool down with slow stretches.'] },
  { id: 'desk-break', category: 'home', title: 'Desk break reset', durationMin: 5, intensity: 'light', gentle: true,
    steps: ['Stand up and shake out your hands and legs.', 'Roll your shoulders and neck slowly.', 'Do ten calf raises.', 'Reach overhead and breathe deeply.', 'Sip some water.'] },
  { id: 'strong-and-steady', category: 'home', title: 'Strong and steady', durationMin: 20, intensity: 'vigorous', gentle: false,
    steps: ['Warm up with marching and arm circles.', 'Do twelve squats.', 'Do ten push-ups on your knees or toes.', 'Hold a plank for as long as feels good.', 'Rest, then repeat the round two more times.', 'Finish with a slow stretch.'] },
  { id: 'body-scan', category: 'relaxation', title: 'Body scan', durationMin: 10, intensity: 'light', gentle: true,
    steps: ['Lie down and close your eyes.', 'Notice your feet and let them soften.', 'Move your attention slowly up through your legs, belly and chest.', 'Relax your hands, arms and shoulders.', 'Soften your face and jaw.', 'Rest here for a few more breaths.'] },
  { id: 'box-breathing', category: 'relaxation', title: 'Slow breathing', durationMin: 5, intensity: 'light', gentle: true,
    steps: ['Sit comfortably.', 'Breathe in for four counts.', 'Hold gently for four counts.', 'Breathe out for four counts.', 'Pause for four counts, then repeat.'] },
  { id: 'cozy-stretch', category: 'relaxation', title: 'Cozy bedtime stretch', durationMin: 8, intensity: 'light', gentle: true,
    steps: ['Sit on your bed and reach forward over your legs.', 'Lie back and hug your knees.', 'Let your knees drop to each side.', 'Stretch your arms overhead and yawn if you want to.', 'Rest with slow breaths.'] },
]
export const routineById = (id: string): Routine | undefined => ROUTINES.find((r) => r.id === id)
