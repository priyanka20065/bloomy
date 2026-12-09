import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppLayout } from './components/layout/AppLayout'
import { ProtectedRoute } from './lib/auth'
import { OfflineProvider } from './lib/offline/OfflineProvider'
import { Login } from './pages/Login'
import { hasShownSplash, Splash } from './pages/Splash'
import { Register } from './pages/Register'
import { UpdatePrompt } from './components/offline/UpdatePrompt'
import { NotificationNavigator } from './components/reminders/NotificationNavigator'
import { RouteLoading } from './components/app/RouteLoading'
import { AppErrorBoundary } from './components/app/ErrorBoundary'
import { ConditionRoute } from './components/app/ConditionRoute'
import { CycleRoute } from './components/app/CycleRoute'

// Every page under App_Layout and the onboarding route is code-split.
const Buddy = lazy(() => import('./pages/Buddy').then((m) => ({ default: m.Buddy })))
const BuddyChat = lazy(() => import('./pages/BuddyChat').then((m) => ({ default: m.BuddyChat })))
const VoiceAssistant = lazy(() => import('./pages/VoiceAssistant').then((m) => ({ default: m.VoiceAssistant })))
const RememberThis = lazy(() => import('./pages/RememberThis').then((m) => ({ default: m.RememberThis })))
const DailyCheckIn = lazy(() => import('./pages/DailyCheckIn').then((m) => ({ default: m.DailyCheckIn })))
const WeeklyPlanner = lazy(() => import('./pages/WeeklyPlanner').then((m) => ({ default: m.WeeklyPlanner })))
const ReminderSettings = lazy(() => import('./pages/ReminderSettings').then((m) => ({ default: m.ReminderSettings })))
const HealthProfile = lazy(() => import('./pages/HealthProfile').then((m) => ({ default: m.HealthProfile })))
const Feedback = lazy(() => import('./pages/Feedback').then((m) => ({ default: m.Feedback })))
const CharacterCustomization = lazy(() => import('./pages/CharacterCustomization').then((m) => ({ default: m.CharacterCustomization })))
const PeriodTracker = lazy(() => import('./pages/PeriodTracker').then((m) => ({ default: m.PeriodTracker })))
const PcosHub = lazy(() => import('./pages/PcosHub').then((m) => ({ default: m.PcosHub })))
const LiverHub = lazy(() => import('./pages/LiverHub').then((m) => ({ default: m.LiverHub })))
const ConditionHub = lazy(() => import('./pages/ConditionHub').then((m) => ({ default: m.ConditionHub })))
const Health = lazy(() => import('./pages/Health').then((m) => ({ default: m.Health })))
const Medicines = lazy(() => import('./pages/Medicines').then((m) => ({ default: m.Medicines })))
const MedicalHistory = lazy(() => import('./pages/MedicalHistory').then((m) => ({ default: m.MedicalHistory })))
const Life = lazy(() => import('./pages/Life').then((m) => ({ default: m.Life })))
const PrivateVault = lazy(() => import('./pages/PrivateVault').then((m) => ({ default: m.PrivateVault })))
const Nutrition = lazy(() => import('./pages/Nutrition').then((m) => ({ default: m.Nutrition })))
const MealDiary = lazy(() => import('./pages/MealDiary').then((m) => ({ default: m.MealDiary })))
const Hydration = lazy(() => import('./pages/Hydration').then((m) => ({ default: m.Hydration })))
const FoodScanner = lazy(() => import('./pages/FoodScanner').then((m) => ({ default: m.FoodScanner })))
const NutritionInsights = lazy(() => import('./pages/NutritionInsights').then((m) => ({ default: m.NutritionInsights })))
const MoodJournal = lazy(() => import('./pages/MoodJournal').then((m) => ({ default: m.MoodJournal })))
const SleepTracker = lazy(() => import('./pages/SleepTracker').then((m) => ({ default: m.SleepTracker })))
const Fitness = lazy(() => import('./pages/Fitness').then((m) => ({ default: m.Fitness })))
const VoiceDiary = lazy(() => import('./pages/VoiceDiary').then((m) => ({ default: m.VoiceDiary })))
const Notes = lazy(() => import('./pages/Notes').then((m) => ({ default: m.Notes })))
const Tasks = lazy(() => import('./pages/Tasks').then((m) => ({ default: m.Tasks })))
const HabitGarden = lazy(() => import('./pages/HabitGarden').then((m) => ({ default: m.HabitGarden })))
const Partner = lazy(() => import('./pages/Partner').then((m) => ({ default: m.Partner })))
const PartnerShared = lazy(() => import('./pages/PartnerShared').then((m) => ({ default: m.PartnerShared })))
const PartnerMessagesScreen = lazy(() => import('./pages/PartnerMessagesScreen').then((m) => ({ default: m.PartnerMessagesScreen })))
const PartnerSettings = lazy(() => import('./pages/PartnerSettings').then((m) => ({ default: m.PartnerSettings })))
const PartnerLockGate = lazy(() => import('./components/partner/PartnerLockGate').then((m) => ({ default: m.PartnerLockGate })))
const Appointments = lazy(() => import('./pages/Appointments').then((m) => ({ default: m.Appointments })))
const Home = lazy(() => import('./pages/Home').then((m) => ({ default: m.Home })))
const ModulePlaceholder = lazy(() => import('./pages/ModulePlaceholder').then((m) => ({ default: m.ModulePlaceholder })))
const NotFound = lazy(() => import('./pages/NotFound').then((m) => ({ default: m.NotFound })))
const Onboarding = lazy(() => import('./pages/Onboarding').then((m) => ({ default: m.Onboarding })))

export function App() {
  const { pathname, search } = useLocation()
  // First render of a page load goes through the splash, which then routes to login, onboarding or the requested page.
  if (!hasShownSplash() && pathname !== '/splash') return <Navigate to="/splash" replace state={{ from: pathname + search }} />
  // OfflineProvider sits inside AuthProvider and ToastProvider (main.tsx) so it sees the Current_User;
  // it holds no entries while signed out.
  return (
    <AppErrorBoundary>
    <OfflineProvider>
      <UpdatePrompt />
      <NotificationNavigator />
      <Suspense fallback={<RouteLoading />}>
      <Routes>
        <Route path="/splash" element={<Splash />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route
          path="/onboarding"
          element={
            <ProtectedRoute allowIncomplete>
              <Onboarding />
            </ProtectedRoute>
          }
        />
        <Route
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Home />} />
          <Route path="health" element={<Health />} />
          <Route path="nutrition" element={<Nutrition />} />
          <Route path="life" element={<Life />} />
          <Route path="buddy" element={<Buddy />} />
          <Route path="buddy/character-customization" element={<CharacterCustomization />} />
          <Route path="health/period-tracker" element={<CycleRoute><PeriodTracker /></CycleRoute>} />
          <Route path="health/pcos-hub" element={<ConditionRoute id="pcos"><PcosHub /></ConditionRoute>} />
          <Route path="health/fatty-liver-hub" element={<ConditionRoute id="liver"><LiverHub /></ConditionRoute>} />
          <Route path="health/thyroid-hub" element={<ConditionRoute id="thyroid"><ConditionHub hubKey="thyroid" /></ConditionRoute>} />
          <Route path="health/diabetes-hub" element={<ConditionRoute id="diabetes"><ConditionHub hubKey="diabetes" /></ConditionRoute>} />
          <Route path="health/anaemia-hub" element={<ConditionRoute id="anaemia"><ConditionHub hubKey="anaemia" /></ConditionRoute>} />
          <Route path="health/blood-pressure-hub" element={<ConditionRoute id="bp"><ConditionHub hubKey="bp" /></ConditionRoute>} />
          <Route path="health/migraine-hub" element={<ConditionRoute id="migraine"><ConditionHub hubKey="migraine" /></ConditionRoute>} />
          <Route path="nutrition/meal-diary" element={<MealDiary />} />
          <Route path="nutrition/hydration" element={<Hydration />} />
          <Route path="nutrition/food-scanner" element={<FoodScanner />} />
          <Route path="nutrition/nutrition-insights" element={<NutritionInsights />} />
          <Route path="health/mood" element={<MoodJournal />} />
          <Route path="health/sleep" element={<SleepTracker />} />
          <Route path="health/fitness" element={<Fitness />} />
          <Route path="health/medical-history" element={<MedicalHistory />} />
          <Route path="health/medicines" element={<Medicines />} />
          <Route path="life/voice-diary" element={<VoiceDiary />} />
          <Route path="life/notes" element={<Notes />} />
          <Route path="life/tasks" element={<Tasks />} />
          <Route path="life/habit-garden" element={<HabitGarden />} />
          <Route path="life/appointments" element={<Appointments />} />
          <Route element={<PartnerLockGate />}>
            <Route path="life/partner" element={<Partner />} />
            <Route path="life/partner/view/:category" element={<PartnerShared />} />
            <Route path="life/partner/messages" element={<PartnerMessagesScreen />} />
            <Route path="life/partner/settings" element={<PartnerSettings />} />
          </Route>
          <Route path="life/private-vault" element={<PrivateVault />} />
          <Route path="buddy/chat" element={<BuddyChat />} />
          <Route path="buddy/voice-assistant" element={<VoiceAssistant />} />
          <Route path="buddy/remember-this" element={<RememberThis />} />
          <Route path="buddy/daily-check-in" element={<DailyCheckIn />} />
          <Route path="life/weekly-planner" element={<WeeklyPlanner />} />
          <Route path="settings/reminders" element={<ReminderSettings />} />
          <Route path="settings/health-profile" element={<HealthProfile />} />
          <Route path="settings/feedback" element={<Feedback />} />
          <Route path=":tab/:slug" element={<ModulePlaceholder />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
    </OfflineProvider>
    </AppErrorBoundary>
  )
}
