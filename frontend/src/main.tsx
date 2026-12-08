import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { Deferred } from './components/Deferred';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ServerDown } from './components/ServerDown';
import { CursorFX } from './components/fx/CursorFX';
import { i18nReady } from './i18n';
import './index.css';
import { RealtimeProvider } from './lib/realtime';
import { clearRetiredStorage } from './lib/retiredStorage';
import { bootstrapSession } from './lib/session';
import { ThemeProvider } from './theme/ThemeProvider';

const qc = new QueryClient({
  defaultOptions: {
    // offlineFirst: try even when the browser says offline, so the service worker can answer with saved reference data
    queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: false, networkMode: 'offlineFirst' },
  },
});
void bootstrapSession();
clearRetiredStorage();

void i18nReady.then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <BrowserRouter>
            <CursorFX />
            <RealtimeProvider>
              <ErrorBoundary><App /></ErrorBoundary>
            </RealtimeProvider>
            <Deferred />
            <ServerDown />
          </BrowserRouter>
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
});
