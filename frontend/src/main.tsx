import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { AuthProvider } from './lib/auth'
import { ToastProvider } from './components/ui/Toast'
import { registerServiceWorker } from './lib/pwa/register'
import { wakeServer } from './lib/serverWake'
import './index.css'

// No-op outside a production build or an insecure context.
void registerServiceWorker()

// Start waking a sleeping free-plan backend right away; nothing waits for this.
void wakeServer()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
