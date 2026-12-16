import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  activeProviderFromPrefs, clearProviderKey, keyForProvider, modelForProvider, readAiPrefs, saveCustomProviderInput,
  setProviderKey, setProviderModel, writeAiPrefs, type AiPrefs,
} from '../api/ai-settings'
import { buildCustomProvider, type AiProvider, type CustomProviderInput } from '../domain/ai'
import { browserStorage, type KeyValueStorage } from '../domain/storage'

interface AiContextValue {
  prefs: AiPrefs
  provider: AiProvider | null
  apiKey: string
  model: string
  settingsOpen: boolean
  openSettings: () => void
  closeSettings: () => void
  setActiveProvider: (id: string) => void
  applyCustomProvider: (input: CustomProviderInput) => { ok: true; provider: AiProvider } | { ok: false; reason: string }
  setKey: (provider: AiProvider, key: string) => void
  selectModel: (provider: AiProvider, model: string) => void
  clearProvider: (provider: AiProvider) => void
}

const Context = createContext<AiContextValue | null>(null)

export function AiProviderScope({ userUuid, children, storage = browserStorage() }: { userUuid: string; children: ReactNode; storage?: KeyValueStorage | null }) {
  const [prefs, setPrefs] = useState<AiPrefs>(() => readAiPrefs(storage, userUuid))
  const [settingsOpen, setSettingsOpen] = useState(false)
  useEffect(() => {
    setPrefs(readAiPrefs(storage, userUuid))
    setSettingsOpen(false)
  }, [userUuid, storage])

  const update = useCallback((recipe: (current: AiPrefs) => AiPrefs) => {
    setPrefs((current) => {
      const next = recipe(current)
      writeAiPrefs(storage, userUuid, next)
      return next
    })
  }, [storage, userUuid])

  const setActiveProvider = useCallback((id: string) => {
    update((current) => ({ ...current, activeProviderId: id }))
  }, [update])

  const applyCustomProvider = useCallback((input: CustomProviderInput) => {
    const built = buildCustomProvider(input)
    if (!built.ok) return built
    update((current) => {
      const next = saveCustomProviderInput(current, input)
      if (built.manualModelId) return setProviderModel(next, built.provider, built.manualModelId)
      if (!next.custom?.modelId) {
        const models = { ...next.models }
        delete models[built.provider.storageId]
        return { ...next, models }
      }
      return next
    })
    return built
  }, [update])

  const setKey = useCallback((provider: AiProvider, key: string) => {
    update((current) => {
      const previous = keyForProvider(current, provider)
      const next = setProviderKey(current, provider, key)
      if (previous !== key) {
        const models = { ...next.models }
        delete models[provider.storageId]
        return { ...next, models }
      }
      return next
    })
  }, [update])

  const selectModel = useCallback((provider: AiProvider, model: string) => {
    update((current) => setProviderModel(current, provider, model))
  }, [update])

  const clearProvider = useCallback((provider: AiProvider) => {
    update((current) => clearProviderKey(current, provider))
  }, [update])

  const provider = useMemo(() => activeProviderFromPrefs(prefs), [prefs])
  const value = useMemo<AiContextValue>(() => ({
    prefs,
    provider,
    apiKey: provider ? keyForProvider(prefs, provider) : '',
    model: provider ? modelForProvider(prefs, provider) : '',
    settingsOpen,
    openSettings: () => setSettingsOpen(true),
    closeSettings: () => setSettingsOpen(false),
    setActiveProvider,
    applyCustomProvider,
    setKey,
    selectModel,
    clearProvider,
  }), [prefs, provider, settingsOpen, setActiveProvider, applyCustomProvider, setKey, selectModel, clearProvider])

  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useAi(): AiContextValue {
  const value = useContext(Context)
  if (!value) throw new Error('AiProviderScope is required')
  return value
}
