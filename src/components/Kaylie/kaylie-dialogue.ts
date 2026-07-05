/**
 * Curated dialogue pools for Kaylie, organized by context.
 * Each pool is an array of strings; the consumer picks one at random.
 */

/** Kaylie's mood states. */
export type KaylieMood =
  | "idle"
  | "happy"
  | "excited"
  | "thinking"
  | "sleeping"
  | "proud"
  | "encouraging";

/** Dialogue context keys. */
export type DialogueContext =
  | "library-empty"
  | "library-first-book"
  | "library-ambient"
  | "session-start"
  | "session-good-wpm"
  | "session-high-accuracy"
  | "session-complete-great"
  | "session-complete-decent"
  | "session-complete-struggle"
  | "level-up"
  | "achievement-unlocked"
  | "long-streak"
  | "comeback"
  | "idle-encouragement"
  | "error-heavy"
  | "onboarding-step-1"
  | "onboarding-step-2"
  | "analytics-initiate"
  | "analytics-scribe"
  | "analytics-archivist"
  | "analytics-high-streak"
  | "achievements-header";

const DIALOGUE: Record<DialogueContext, string[]> = {
  "library-empty": [
    "Your library is empty! Let's find you a book.",
    "I love a good story. Let's add one!",
    "Every great typist starts with a great book.",
  ],
  "library-first-book": [
    "Ooh, new reading material! Let's dive in!",
    "A fresh book! I can't wait to read along.",
  ],
  "library-ambient": [
    "You're close to finishing that one!",
    "Ready for another chapter?",
    "I wonder what happens next…",
    "Such a cozy library we've got here.",
  ],
  "session-start": [
    "Paws ready? Let's type!",
    "I believe in you!",
    "Let's make this session count!",
    "Focus time! You've got this.",
  ],
  "session-good-wpm": [
    "You're on fire today! 🔥",
    "Faster than my tail!",
    "Incredible speed! Keep it up!",
    "Zoom zoom! You're flying!",
  ],
  "session-high-accuracy": [
    "Purr-fect accuracy!",
    "Not a whisker out of place.",
    "Flawless! Every letter counts.",
  ],
  "session-complete-great": [
    "That was amazing! I'm so impressed!",
    "Wow, what a session! You're a natural.",
    "You crushed it! High paw! 🐾",
  ],
  "session-complete-decent": [
    "Nice work! Every session counts.",
    "Great session! Time for a stretch.",
    "Solid effort — you're building momentum!",
  ],
  "session-complete-struggle": [
    "Keep going, you're improving!",
    "Practice makes purr-fect. You'll get there!",
    "Don't give up — I'm rooting for you!",
  ],
  "level-up": [
    "You leveled up! I'm so proud of you!",
    "New level unlocked! Look at you grow!",
    "Higher and higher we climb!",
  ],
  "achievement-unlocked": [
    "Look at that shiny new badge!",
    "You earned it! Well deserved.",
    "Another achievement in the bag! 🏆",
  ],
  "long-streak": [
    "What a streak! We're unstoppable!",
    "Day after day — you're incredible!",
    "Keep this streak alive!",
  ],
  "comeback": [
    "Welcome back! I missed you!",
    "There you are! Let's get back to it.",
    "I've been waiting for you! Ready to type?",
  ],
  "idle-encouragement": [
    "Take your time — I'm right here.",
    "Need a moment? I'll wait.",
    "Whenever you're ready!",
  ],
  "error-heavy": [
    "Take it slow — accuracy beats speed!",
    "No rush. Let's focus on getting it right.",
    "Slow and steady wins the race!",
  ],
  "onboarding-step-1": [
    "Hi, I'm Kaylie! 🐱 Click here to add your first book!",
  ],
  "onboarding-step-2": [
    "This menu has everything — analytics, settings, and more!",
  ],
  "analytics-initiate": [
    "We're just getting started! Keep at it.",
    "Every expert was once a beginner.",
  ],
  "analytics-scribe": [
    "You're becoming a real scribe!",
    "Your skills are really growing!",
  ],
  "analytics-archivist": [
    "Look at those stats! I'm so proud.",
    "You've come so far. Truly impressive!",
  ],
  "analytics-high-streak": [
    "What a streak! You're unstoppable!",
    "Consistency is your superpower!",
  ],
  "achievements-header": [
    "Let's work toward the next badge!",
    "So many milestones to chase!",
    "Every badge tells a story.",
  ],
};

/**
 * Picks a random dialogue line from a context pool.
 *
 * @param context - The dialogue context key.
 * @returns A random line from the pool, or an empty string if the context is unknown.
 */
export function pickDialogue(context: DialogueContext): string {
  const pool = DIALOGUE[context];
  if (!pool || pool.length === 0) return "";
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Determines Kaylie's mood from live typing metrics.
 *
 * @param wpm - Current words per minute.
 * @param accuracy - Current accuracy percentage.
 * @param averageWpm - User's historical average WPM.
 * @param idleSeconds - Seconds since last keystroke.
 * @returns The appropriate KaylieMood.
 */
export function moodFromMetrics(
  wpm: number,
  accuracy: number,
  averageWpm: number,
  idleSeconds: number,
): KaylieMood {
  if (idleSeconds >= 30) return "sleeping";
  if (accuracy < 85) return "encouraging";
  if (wpm > averageWpm * 1.15 && accuracy > 95) return "excited";
  if (wpm > averageWpm && accuracy > 90) return "happy";
  if (accuracy > 98) return "proud";
  return "idle";
}
