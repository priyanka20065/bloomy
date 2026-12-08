/**
 * Copy and check-in field configuration for the condition hubs added after PCOS and Fatty liver:
 * Thyroid, Diabetes, Anaemia, High blood pressure and Migraine.
 * Wording is supportive and general. It never diagnoses, never names a dose and never interprets a number:
 * hand-entered readings are shown exactly as they were typed.
 */
import type { Accent } from '../components/ui/accents'
import type { EduCard } from '../data/education'
import { HUB_SYMPTOM_IDS, type Metric, type NewHub } from './wellness'

export interface SymptomOption {
  id: string
  label: string
}

export interface ConditionHubConfig {
  key: NewHub
  title: string
  intro: string
  icon: string
  accent: Accent
  /** Scale questions shown in the check-in (1-5 energy and sleep quality). */
  scales: ('energy' | 'sleepQuality')[]
  /** Number questions shown in the check-in. */
  nums: ('sleepHours' | 'exerciseMin' | 'steps')[]
  /** Hand-entered readings. Stored as typed, listed as typed. */
  readings: Metric[]
  symptoms: SymptomOption[]
  /** Stat shown fourth in the header, besides check-ins and streak. */
  headerMetrics: Metric[]
  disclaimer: string
  education: EduCard[]
  notesHint: string
}

const SYMPTOM_LABELS: Record<string, string> = {
  fatigue: 'Tiredness',
  cold_sensitivity: 'Feeling cold',
  heat_sensitivity: 'Feeling warm',
  hair_thinning: 'Hair thinning',
  dry_skin: 'Dry skin',
  weight_change: 'Weight change',
  palpitations: 'Racing heart',
  constipation: 'Constipation',
  brain_fog: 'Brain fog',
  low_mood: 'Low mood',
  thirst: 'Thirst',
  frequent_urination: 'Needing the toilet often',
  blurred_vision: 'Blurred vision',
  hunger: 'Hunger',
  numbness_tingling: 'Numbness or tingling',
  slow_healing: 'Slow healing',
  dizziness: 'Dizziness',
  pale_skin: 'Pale skin',
  shortness_of_breath: 'Short of breath',
  cold_hands_feet: 'Cold hands or feet',
  headache: 'Headache',
  brittle_nails: 'Brittle nails',
  fast_heartbeat: 'Fast heartbeat',
  chest_discomfort: 'Chest discomfort',
  nosebleed: 'Nosebleed',
  aura: 'Aura',
  nausea: 'Nausea',
  light_sensitivity: 'Light sensitivity',
  sound_sensitivity: 'Sound sensitivity',
  neck_tension: 'Neck tension',
  visual_disturbance: 'Visual disturbance',
}

const symptomsFor = (key: NewHub): SymptomOption[] => HUB_SYMPTOM_IDS[key].map((id) => ({ id, label: SYMPTOM_LABELS[id] ?? id }))

export const symptomLabel = (id: string): string => SYMPTOM_LABELS[id] ?? id

const ask = (what: string) => `This hub is not medical advice and does not replace your doctor. It helps you ${what}. Talk to your doctor about your health.`

export const CONDITION_HUB_CONFIG: Record<NewHub, ConditionHubConfig> = {
  thyroid: {
    key: 'thyroid',
    title: 'Thyroid Hub',
    intro: 'Keep your daily energy, mood and routines in one calm place, ready for your next doctor visit.',
    icon: 'spa',
    accent: 'sage',
    scales: ['energy', 'sleepQuality'],
    nums: ['sleepHours', 'exerciseMin'],
    readings: [],
    symptoms: symptomsFor('thyroid'),
    headerMetrics: ['energy'],
    disclaimer: ask('keep notes about how you feel and prepare questions'),
    notesHint: 'Questions for your doctor, how you felt, or anything you want to remember.',
    education: [
      {
        id: 'thyroid-about',
        icon: 'info',
        title: 'About the thyroid',
        body: 'The thyroid is a small gland in the neck that helps set how your body uses energy. Your doctor decides which tests and care fit you, so ask them what applies to you.',
      },
      {
        id: 'thyroid-routine',
        icon: 'schedule',
        title: 'A steady routine',
        body: 'Some people find a regular daily routine for meals, sleep and movement easier to keep track of. Write down anything you want to ask at your next visit.',
      },
      {
        id: 'thyroid-notes',
        icon: 'edit_note',
        title: 'Notes for your doctor',
        body: 'A few weeks of notes on energy, sleep and mood can help you describe your recent weeks. Bring them along and talk them through with your doctor.',
      },
      {
        id: 'thyroid-labs',
        icon: 'lab_profile',
        title: 'Lab reports',
        body: 'Lab ranges differ between labs. Keep your reports together and go through them with your doctor, who knows your history.',
      },
    ],
  },
  diabetes: {
    key: 'diabetes',
    title: 'Diabetes Hub',
    intro: 'Note your daily habits and the readings you take, and keep them tidy for your doctor visits.',
    icon: 'glucose',
    accent: 'peach',
    scales: ['energy', 'sleepQuality'],
    nums: ['sleepHours', 'exerciseMin', 'steps'],
    readings: ['glucose_mg_dl'],
    symptoms: symptomsFor('diabetes'),
    headerMetrics: ['exerciseMin'],
    disclaimer: ask('keep your own readings and habits in one place'),
    notesHint: 'Questions for your doctor, how your day went, or anything you want to remember.',
    education: [
      {
        id: 'diabetes-about',
        icon: 'info',
        title: 'Your own readings',
        body: 'Readings you type in are saved exactly as you enter them. Bloomly does not judge them. Your doctor can tell you what your numbers mean for you.',
      },
      {
        id: 'diabetes-move',
        icon: 'directions_walk',
        title: 'Gentle movement',
        body: 'Many people find a short walk after a meal a comfortable habit to build. Ask your doctor what is right for you before changing your routine.',
      },
      {
        id: 'diabetes-food',
        icon: 'nutrition',
        title: 'Regular meals',
        body: 'Noting when and what you eat can make it easier to talk through your day with your doctor or a dietitian, who can build a plan that suits you.',
      },
      {
        id: 'diabetes-visits',
        icon: 'event_available',
        title: 'Before a visit',
        body: 'Bring your notes and readings to appointments and write down your questions in advance. Your care team will guide the next steps.',
      },
    ],
  },
  anaemia: {
    key: 'anaemia',
    title: 'Anaemia Hub',
    intro: 'Follow your energy and how you feel day to day, and keep questions ready for your doctor.',
    icon: 'bloodtype',
    accent: 'rose',
    scales: ['energy', 'sleepQuality'],
    nums: ['sleepHours', 'exerciseMin'],
    readings: [],
    symptoms: symptomsFor('anaemia'),
    headerMetrics: ['energy'],
    disclaimer: ask('keep notes about how you feel and prepare questions'),
    notesHint: 'Questions for your doctor, how you felt, or anything you want to remember.',
    education: [
      {
        id: 'anaemia-about',
        icon: 'info',
        title: 'About anaemia',
        body: 'Anaemia relates to the blood and how it carries oxygen. There are different reasons for it, and only a doctor can tell you what applies to you.',
      },
      {
        id: 'anaemia-food',
        icon: 'nutrition',
        title: 'Everyday meals',
        body: 'Beans, lentils, leafy greens and a varied plate are common themes in everyday eating advice. A dietitian or your doctor can help you plan what suits you.',
      },
      {
        id: 'anaemia-rest',
        icon: 'bedtime',
        title: 'Rest and pacing',
        body: 'Listening to your energy through the day and building in breaks can help. If you feel unwell, speak with your doctor.',
      },
      {
        id: 'anaemia-labs',
        icon: 'lab_profile',
        title: 'Lab reports',
        body: 'Lab ranges differ between labs, age and sex. Keep your reports together and go through them with your doctor.',
      },
    ],
  },
  bp: {
    key: 'bp',
    title: 'Blood Pressure Hub',
    intro: 'Keep the readings you take and your daily habits together, ready to share with your doctor.',
    icon: 'monitor_heart',
    accent: 'plum',
    scales: ['energy', 'sleepQuality'],
    nums: ['sleepHours', 'exerciseMin', 'steps'],
    readings: ['systolic', 'diastolic'],
    symptoms: symptomsFor('bp'),
    headerMetrics: ['steps'],
    disclaimer: ask('keep your own readings and habits in one place'),
    notesHint: 'Questions for your doctor, when you took a reading, or anything you want to remember.',
    education: [
      {
        id: 'bp-about',
        icon: 'info',
        title: 'Your own readings',
        body: 'Readings you type in are saved exactly as you enter them. Bloomly does not judge them. Your doctor can tell you what they mean for you.',
      },
      {
        id: 'bp-routine',
        icon: 'schedule',
        title: 'Same time, same way',
        body: 'Many people note the time of day and whether they were resting when they took a reading. Ask your doctor or pharmacist how they would like you to take readings.',
      },
      {
        id: 'bp-move',
        icon: 'directions_walk',
        title: 'Daily movement',
        body: 'Steady movement like walking is a gentle habit to build. Ask your doctor how much is right for you.',
      },
      {
        id: 'bp-visits',
        icon: 'event_available',
        title: 'Before a visit',
        body: 'Bring your readings and notes to appointments and write down your questions in advance.',
      },
    ],
  },
  migraine: {
    key: 'migraine',
    title: 'Migraine Hub',
    intro: 'Note headache days, what came with them and how you slept, so patterns are easier to talk through.',
    icon: 'neurology',
    accent: 'mist',
    scales: ['energy', 'sleepQuality'],
    nums: ['sleepHours'],
    readings: ['headache_level'],
    symptoms: symptomsFor('migraine'),
    headerMetrics: ['headache_level'],
    disclaimer: ask('keep a record of your headache days and prepare questions'),
    notesHint: 'What you were doing, what you ate, or questions for your doctor.',
    education: [
      {
        id: 'migraine-about',
        icon: 'info',
        title: 'Keeping a headache record',
        body: 'Writing down when a headache starts, how strong it feels and what came with it can help you describe it to your doctor.',
      },
      {
        id: 'migraine-sleep',
        icon: 'bedtime',
        title: 'Sleep and routine',
        body: 'Some people notice that regular sleep and meal times feel easier on them. Your own entries can show whether that is true for you.',
      },
      {
        id: 'migraine-rest',
        icon: 'dark_mode',
        title: 'A calm space',
        body: 'Many people find a quiet, dim room and a glass of water comforting during a rough day. If headaches worry you, talk to your doctor.',
      },
      {
        id: 'migraine-visits',
        icon: 'event_available',
        title: 'Before a visit',
        body: 'Bring your notes and write down your questions in advance. Your doctor can guide what comes next.',
      },
    ],
  },
}
