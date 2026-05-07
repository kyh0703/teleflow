import React from 'react'
import {createRoot} from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
import { OverlayProvider } from 'overlay-kit'
import { RouterProvider } from '@tanstack/react-router'
import { I18nProvider } from '@/lib/i18n/provider'
import './index.css'
import { router } from './router'

const container = document.getElementById('root')

const root = createRoot(container!)

root.render(
    <React.StrictMode>
        <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
            storageKey="teleflow-theme"
            themes={['light', 'dark']}
        >
            <I18nProvider>
                <OverlayProvider>
                    <RouterProvider router={router} />
                </OverlayProvider>
            </I18nProvider>
        </ThemeProvider>
    </React.StrictMode>
)
