import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import type { MessageKey } from '../i18n'
import { THEME_KEY, browserStorage, safeRead, safeWrite } from '../domain/storage'

export const themes = [
  { id: 'warm', color: '#ad492c', labelKey: 'themeWarm' as MessageKey },
  { id: 'forest', color: '#34624e', labelKey: 'themeForest' as MessageKey },
  { id: 'blue', color: '#245ea5', labelKey: 'themeBlue' as MessageKey },
  { id: 'plum', color: '#7b3c99', labelKey: 'themePlum' as MessageKey },
] as const

export type ThemeId = (typeof themes)[number]['id']

function loadTheme(): ThemeId {
  const stored = safeRead(browserStorage(), THEME_KEY)
  return themes.some((theme) => theme.id === stored) ? stored as ThemeId : 'warm'
}

const Context = createContext<{ theme: ThemeId; setTheme: (theme: ThemeId) => void }>({ theme: 'warm', setTheme: () => {} })

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, updateTheme] = useState<ThemeId>(loadTheme)
  useLayoutEffect(() => {
    const definition = themes.find((entry) => entry.id === theme) ?? themes[0]
    document.documentElement.style.setProperty('--brand', definition.color)
    document.documentElement.dataset.theme = definition.id
  }, [theme])
  const setTheme = useCallback((next: ThemeId) => {
    updateTheme(next)
    safeWrite(browserStorage(), THEME_KEY, next)
  }, [])
  return <Context.Provider value={{ theme, setTheme }}>{children}</Context.Provider>
}

export const useTheme = () => useContext(Context)
