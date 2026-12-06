import type { BunnyState } from './states'

/**
 * Short English lines the bunny can say, 2 or 3 per state, each at most 120 characters.
 * Period support lines offer comfort only: no medicines, doses, diagnoses or treatment.
 */
export const BUNNY_LINES: Record<BunnyState, readonly string[]> = {
  happy: [
    'Yay, I am so happy to see you!',
    'Today feels like a lovely day. Hop hop!',
    'You make my ears wiggle with joy.',
  ],
  sad: [
    "Aww, I'm feeling a little blue. A hug would help.",
    "It's okay to have soft days. I'm right here with you.",
  ],
  excited: [
    'Ooh, this is so exciting!',
    "I can't stop bouncing! What's next?",
    "Wheee! Let's do this together!",
  ],
  sleepy: [
    'Yawn… it might be time to rest soon.',
    'My eyes are getting heavy. Sweet dreams are close.',
  ],
  motivational: [
    'You can do it! One small step at a time.',
    "I believe in you. Let's make today count!",
    'Every little effort helps you bloom.',
  ],
  curious: [
    'Ooh, what is this? Tell me more!',
    'Hmm, I wonder what we will discover today.',
  ],
  talking: [
    "Hi there! I'm so glad we get to chat.",
    'Did you know bunnies love a good cuddle?',
    'Thanks for spending time with me today.',
  ],
  thinking: [
    'Hmm, let me think about that…',
    'Thinking cap on. Give me a moment!',
  ],
  drinking: [
    'Glug glug! Water helps us both feel fresh.',
    'Sip by sip, we are staying hydrated!',
    'Mmm, cool water. Thank you for the reminder!',
  ],
  eating: [
    'Yum! A tasty snack for a happy tummy.',
    'Munch munch. Nourishing food is a little gift to yourself.',
  ],
  periodSupport: [
    "I'm here for you. Let's take it slow and cozy today.",
    'Warm hugs and gentle rest, whenever you need them.',
    "You're doing great. Be kind to yourself today.",
  ],
  celebrating: [
    'Hooray! You did it!',
    'Confetti time! I am so proud of you.',
    "What a win! Let's celebrate together!",
  ],
}

/** Picks one line for the state. `rng` returns a number in [0, 1). */
export const pickLine = (state: BunnyState, rng: () => number = Math.random): string => {
  const lines = BUNNY_LINES[state]
  return lines[Math.floor(rng() * lines.length)]
}
