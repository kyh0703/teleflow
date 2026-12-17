import React from 'react'
import {createRoot} from 'react-dom/client'
import { Button } from '@/components/ui/button'
import { ThemeProvider } from 'next-themes'
import { themes } from '@/lib/themes'
import { OverlayProvider } from 'overlay-kit'
import { RouterProvider } from '@tanstack/react-router'
import { QueryClientProvider } from '@tanstack/react-query'
import queryClient from '@/lib/query-client'
import { workspaceQuery } from '@/features/workspaces/initialize'
import { workspaceStorageKey } from '@/features/workspaces/storage'
import './index.css'

const container = document.getElementById('root')

const root = createRoot(container!)

async function start() {
  const { activeId } = await queryClient.query(workspaceQuery)
  const [{ I18nProvider }, { router }, { listenPbxProfiles }] = await Promise.all([
    import('@/lib/i18n/provider'),
    import('./router'),
    import('@/features/settings/store/pbx-catalog'),
  ])
  listenPbxProfiles(activeId)
  root.render(
    <React.StrictMode>
        <ThemeProvider
            attribute="class"
            defaultTheme="light"
            enableColorScheme={false}
            enableSystem
            disableTransitionOnChange
            storageKey={workspaceStorageKey('teleflow-theme')}
            themes={themes}
        >
            <I18nProvider>
                <OverlayProvider>
                    <QueryClientProvider client={queryClient}>
                        <RouterProvider router={router} />
                    </QueryClientProvider>
                </OverlayProvider>
            </I18nProvider>
        </ThemeProvider>
    </React.StrictMode>
  )
}

void start().catch(() => {
  const ko = navigator.language.startsWith('ko')
  root.render(<main className="grid min-h-screen place-content-center justify-items-center gap-4">
    <p role="alert">{ko ? '워크스페이스를 열 수 없습니다. 저장 공간과 권한을 확인하세요.' : 'Cannot open the workspace. Check storage and permissions.'}</p>
    <Button type="button" onClick={() => window.location.reload()}>{ko ? '다시 시도' : 'Retry'}</Button>
  </main>)
})
