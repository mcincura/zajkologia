import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { isChatWindow } from './chat/chatDevice'
import { captureInstallPrompt } from './chat/chatPush'

const dedicatedChat = import.meta.env.VITE_CHAT_ENABLED !== 'false' && isChatWindow()
const ChatApp = lazy(() => import('./chat/ChatApp'))
if (dedicatedChat) {
  // Use the dedicated manifest on the Vite dev server and SPA fallback too.
  const manifest = document.querySelector('link[rel="manifest"]')
  if (manifest && manifest.getAttribute('href') !== '/admin-chat.webmanifest') {
    manifest.setAttribute('href', '/admin-chat.webmanifest')
  }
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1.0, viewport-fit=cover')
  document.title = 'Zajkológia Chat'
  captureInstallPrompt()
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {dedicatedChat ? (
      <Suspense fallback={<p role="status">Načítavam správy…</p>}>
        <ChatApp />
      </Suspense>
    ) : <App />}
  </StrictMode>,
)
