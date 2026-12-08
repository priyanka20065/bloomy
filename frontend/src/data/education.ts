import { CONDITION_HUB_CONFIG } from '../lib/conditionHubs'
import type { Hub } from '../lib/wellness'

export interface EduCard {
  id: string
  icon: string
  title: string
  body: string
}

/** Short, general information. Not medical advice; every card points back to a doctor. */
export const EDUCATION: Record<Hub, EduCard[]> = {
  pcos: [
    {
      id: 'pcos-about',
      icon: 'info',
      title: 'What is PCOS?',
      body: 'PCOS is a common hormonal pattern that can show up as irregular cycles, acne or changes in hair. It looks different for everyone. Only a doctor can tell you what applies to you.',
    },
    {
      id: 'pcos-cycle',
      icon: 'calendar_month',
      title: 'Why track your cycle',
      body: 'Dates and lengths from a few months give your doctor a clearer picture than memory alone. Bring your tracker to appointments and talk to your doctor about what you see.',
    },
    {
      id: 'pcos-move',
      icon: 'directions_walk',
      title: 'Gentle movement',
      body: 'Many people find regular, comfortable movement such as walking, stretching or dancing easier to keep up than hard workouts. Choose what feels good, and check with your doctor if you are unsure.',
    },
    {
      id: 'pcos-food',
      icon: 'nutrition',
      title: 'Steady meals',
      body: 'Regular meals with vegetables, protein and fibre can help you feel steady through the day. A dietitian or your doctor can help you build a plan that suits you.',
    },
    {
      id: 'pcos-sleep',
      icon: 'bedtime',
      title: 'Sleep and stress',
      body: 'Rest and calm time matter for energy and mood. A regular bedtime and a short wind-down can help. If sleep stays hard, talk to your doctor.',
    },
  ],
  liver: [
    {
      id: 'liver-about',
      icon: 'info',
      title: 'About fatty liver',
      body: 'Fatty liver means extra fat is stored in the liver. Many people have no signs. Tests and the plan come from your doctor, so ask them what your results mean for you.',
    },
    {
      id: 'liver-food',
      icon: 'nutrition',
      title: 'Everyday eating habits',
      body: 'Vegetables, whole grains, and fewer sugary drinks and fried meals are common themes in healthy eating advice. Your doctor or a dietitian can tailor this to you.',
    },
    {
      id: 'liver-move',
      icon: 'directions_walk',
      title: 'Daily movement',
      body: 'Steady activity like walking most days is a gentle habit to build. Ask your doctor how much is right for you.',
    },
    {
      id: 'liver-alcohol',
      icon: 'local_bar',
      title: 'Alcohol and your liver',
      body: 'Alcohol is processed by the liver. Ask your doctor what is right for you, and be honest about how much you drink so they can help.',
    },
    {
      id: 'liver-labs',
      icon: 'lab_profile',
      title: 'Reading lab reports',
      body: 'Lab ranges differ between labs, age and sex. A single number does not tell the whole story. Keep your reports together and go through them with your doctor.',
    },
  ],
  thyroid: CONDITION_HUB_CONFIG.thyroid.education,
  diabetes: CONDITION_HUB_CONFIG.diabetes.education,
  anaemia: CONDITION_HUB_CONFIG.anaemia.education,
  bp: CONDITION_HUB_CONFIG.bp.education,
  migraine: CONDITION_HUB_CONFIG.migraine.education,
}

export const HUB_DISCLAIMER: Record<Hub, string> = {
  pcos: 'Bloomly does not diagnose or treat PCOS. This hub helps you notice patterns and prepare for doctor visits. Talk to your doctor about your health.',
  liver: 'Bloomly does not diagnose or treat fatty liver or any other condition. This hub helps you keep habits and results in one place. Talk to your doctor about your health.',
  thyroid: CONDITION_HUB_CONFIG.thyroid.disclaimer,
  diabetes: CONDITION_HUB_CONFIG.diabetes.disclaimer,
  anaemia: CONDITION_HUB_CONFIG.anaemia.disclaimer,
  bp: CONDITION_HUB_CONFIG.bp.disclaimer,
  migraine: CONDITION_HUB_CONFIG.migraine.disclaimer,
}
