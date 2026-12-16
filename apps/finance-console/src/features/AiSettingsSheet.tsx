import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, LoaderCircle, RefreshCw, Trash2 } from 'lucide-react'
import { Button, Field, Notice, Sheet } from '../ui'
import { useI18n, type MessageKey } from '../i18n'
import { useAi } from './AiContext'
import { AiClientError, loadProviderModels, type AiErrorCode } from '../api/ai-client'
import { DEFAULT_PROVIDER_ID, orderModels, presetProviders, resolveDefaultModel, type AiProvider, type CustomProviderInput, type LoadedModel } from '../domain/ai'
import { errorInfo } from '../shared/errors'

function localErrorKey(code: string): MessageKey {
  if (code === 'ai_empty_models') return 'aiModelsEmpty'
  if (code === 'ai_too_many_pages') return 'aiTooManyPages'
  if (code === 'ai_file_preparation_failed') return 'aiFilePreparationFailed'
  return errorInfo(new AiClientError(code as AiErrorCode)).key
}

function imageLabel(model: LoadedModel, t: (key: MessageKey) => string): string {
  if (model.image === 'yes') return t('aiModelImageYes')
  if (model.image === 'no') return t('aiModelImageNo')
  return t('aiModelImageUnknown')
}

export function AiSettingsSheet() {
  const { t } = useI18n()
  const { prefs, provider, apiKey, model, settingsOpen, closeSettings, setActiveProvider, applyCustomProvider, setKey, selectModel, clearProvider } = useAi()
  const providerId = provider?.storageId ?? ''
  const providerIdRef = useRef(provider)
  providerIdRef.current = provider
  const modelRef = useRef(model)
  modelRef.current = model
  const selectModelRef = useRef(selectModel)
  selectModelRef.current = selectModel

  const [keyDraft, setKeyDraft] = useState(apiKey)
  const [showKey, setShowKey] = useState(false)
  const [models, setModels] = useState<LoadedModel[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState<MessageKey | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [customDraft, setCustomDraft] = useState<CustomProviderInput>({ name: '', baseUrl: '', modelsUrl: '', modelId: '' })
  const [customError, setCustomError] = useState('')
  const [manualModel, setManualModel] = useState('')
  const [manualSaved, setManualSaved] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)
  const loadedSignature = useRef('')
  const loadSequence = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const wasOpen = useRef(false)

  useEffect(() => {
    if (!settingsOpen) {
      wasOpen.current = false
      abortRef.current?.abort()
      loadSequence.current += 1
      return
    }
    const opening = !wasOpen.current
    wasOpen.current = true
    setKeyDraft(apiKey)
    setShowKey(false)
    setModels([])
    setLoadError('')
    setNotice(null)
    setManualModel('')
    setManualSaved(false)
    if (opening) setAdvancedOpen(!provider)
    if (prefs.custom) setCustomDraft({ ...prefs.custom })
    loadedSignature.current = ''
    // Sync on open or when switching provider identity; typing the key is handled locally.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen, providerId])

  useEffect(() => {
    if (!settingsOpen) return
    const active = providerIdRef.current
    if (!active) return
    if (!keyDraft.trim()) {
      abortRef.current?.abort()
      loadSequence.current += 1
      setModels([])
      setLoading(false)
      setLoadError('')
      loadedSignature.current = ''
      return
    }
    const signature = `${active.storageId}\n${keyDraft}`
    if (loadedSignature.current === signature) return
    const timer = window.setTimeout(() => { void runLoad(active, keyDraft) }, 600)
    return () => window.clearTimeout(timer)
    // retryNonce intentionally retriggers after a failed model load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen, providerId, keyDraft, retryNonce])

  useEffect(() => () => { abortRef.current?.abort() }, [])

  async function runLoad(active: AiProvider, key: string) {
    if (!key.trim()) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const sequence = ++loadSequence.current
    const signature = `${active.storageId}\n${key}`
    setLoading(true)
    setLoadError('')
    setNotice(null)
    setManualSaved(false)
    try {
      const loaded = await loadProviderModels(active, key, controller.signal)
      if (sequence !== loadSequence.current) return
      const ordered = orderModels(loaded, active.defaultModel)
      setModels(ordered)
      loadedSignature.current = signature
      if (loaded.length === 0) {
        setLoadError('ai_empty_models')
        return
      }
      const current = modelRef.current
      if (current && ordered.some((entry) => entry.id === current)) return
      if (current) {
        selectModelRef.current(active, '')
        setNotice('aiModelChanged')
        return
      }
      const candidate = resolveDefaultModel(ordered, active.defaultModel)
      if (candidate) selectModelRef.current(active, candidate)
    } catch (error) {
      if (error instanceof AiClientError && error.code === 'ai_cancelled') return
      if (sequence !== loadSequence.current) return
      loadedSignature.current = ''
      setModels([])
      setLoadError(error instanceof AiClientError ? error.code : 'ai_unknown')
    } finally {
      if (sequence === loadSequence.current) setLoading(false)
    }
  }

  const activeProvider = provider
  const selectableModels: LoadedModel[] = models.length > 0
    ? models
    : activeProvider && model && !models.some((entry) => entry.id === model)
      ? [{ id: model, name: model, image: 'unknown' }]
      : []
  const manualOption = activeProvider && model && !models.some((entry) => entry.id === model)
  const providerValue = prefs.activeProviderId === 'custom' ? 'custom' : activeProvider?.id ?? DEFAULT_PROVIDER_ID
  const presets = presetProviders()
  const defaultPreset = presets.find((entry) => entry.id === DEFAULT_PROVIDER_ID)
  const domesticPresets = presets.filter((entry) => entry.id !== DEFAULT_PROVIDER_ID)

  async function applyCustom() {
    const result = applyCustomProvider(customDraft)
    if (!result.ok) {
      setCustomError(result.reason)
      return
    }
    setCustomError('')
    setNotice(null)
    setCustomDraft((current) => ({ ...current, name: result.provider.name, baseUrl: current.baseUrl.trim(), modelsUrl: current.modelsUrl?.trim() || '', modelId: current.modelId?.trim() || '' }))
    setModels([])
    setLoadError('')
    loadedSignature.current = ''
  }

  return <Sheet open={settingsOpen} onClose={closeSettings} title={t('aiSettingsTitle')} className="ai-settings-sheet">
    <div className="stack">
      <p className="lead">{t('aiSettingsSubtitle')}</p>

      {activeProvider ? <div className="ai-provider-card">
        <span className="ai-provider-label">{t('aiProvider')}</span>
        <strong>{activeProvider.name}</strong>
        <small>{t('aiProviderFixedNote')}</small>
      </div> : <Notice tone="warn">{t('aiNeedSettings')}</Notice>}

      {activeProvider && <>
        <Field label={t('aiApiKey')} hint={t('aiKeyHint')} required>
          <div className="password-row">
            <input type={showKey ? 'text' : 'password'} value={keyDraft} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={t('aiKeyPlaceholder')} onChange={(event) => {
              const value = event.target.value
              setKeyDraft(value)
              setKey(activeProvider, value)
              setManualSaved(false)
            }} />
            <Button variant="secondary" size="sm" aria-label={showKey ? t('aiHideKey') : t('aiShowKey')} onClick={() => setShowKey((value) => !value)}>
              {showKey ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              {showKey ? t('aiHideKey') : t('aiShowKey')}
            </Button>
          </div>
        </Field>
        <div className="ai-model-area">
          <div className="row-between">
            <span className="field-label">{t('aiSelectModel')}</span>
            <Button variant="ghost" size="sm" disabled={!keyDraft.trim() || loading} onClick={() => setRetryNonce((value) => value + 1)}>
              <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />{t('aiLoadModels')}
            </Button>
          </div>
          {loading && <p className="inline-status" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" />{t('aiLoadingModels')}</p>}
          {!loading && loadError && <Notice tone="error" title={t(localErrorKey(loadError))} action={<Button variant="secondary" size="sm" onClick={() => setRetryNonce((value) => value + 1)}>{t('retry')}</Button>} />}
          {!loading && !loadError && models.length > 0 && <p className="field-help">{t('aiModelsLoaded', { count: models.length })}</p>}
          {notice && <Notice tone="info">{t(notice)}</Notice>}
          <select aria-label={t('aiSelectModel')} value={activeProvider && model && selectableModels.some((entry) => entry.id === model) ? model : ''} disabled={selectableModels.length === 0 || loading} onChange={(event) => {
            selectModel(activeProvider, event.target.value)
            setManualSaved(false)
          }}>
            <option value="">{t('aiModelPlaceholder')}</option>
            {selectableModels.map((entry) => <option key={entry.id} value={entry.id}>
              {entry.name}{entry.name !== entry.id ? ` · ${entry.id}` : ''} · {manualOption && entry.id === model ? t('aiManualModelOption', { model: entry.id }) : imageLabel(entry, t)}
            </option>)}
          </select>
          {!keyDraft.trim() && <Notice tone="info">{t('aiNoKey')}</Notice>}
          {loadError === 'ai_models_unavailable' && <div className="manual-model-box">
            <Notice tone="warn">{t('aiModelsUnavailable')}</Notice>
            <Field label={t('aiManualModelId')}>
              <div className="inline-field">
                <input value={manualModel} maxLength={160} placeholder={t('aiManualModelId')} onChange={(event) => setManualModel(event.target.value)} />
                <Button variant="secondary" disabled={!manualModel.trim()} onClick={() => {
                  selectModel(activeProvider, manualModel.trim())
                  setManualSaved(true)
                }}>{t('aiUseManualModel')}</Button>
              </div>
            </Field>
            {manualSaved && <p className="field-help" role="status">{t('aiSavedLocal')}</p>}
          </div>}
          {model && !loading && <div className="row-end">
            <Button variant="ghost" size="sm" onClick={() => {
              clearProvider(activeProvider)
              setKeyDraft('')
              setModels([])
              setLoadError('')
              setManualModel('')
              setManualSaved(false)
              loadedSignature.current = ''
            }}><Trash2 size={14} aria-hidden="true" />{t('aiClearKey')}</Button>
          </div>}
        </div>
      </>}

      <div className="advanced-block">
        <Button variant="ghost" className="advanced-toggle" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((value) => !value)}>{t('aiAdvanced')}</Button>
        {advancedOpen && <div className="stack advanced-content">
          <Field label={t('aiProvider')} hint={t('aiProviderPresetHint')}>
            <select value={providerValue} onChange={(event) => {
              const value = event.target.value
              setActiveProvider(value)
              setCustomError('')
              setLoadError('')
              setNotice(null)
              setModels([])
              loadedSignature.current = ''
            }}>
              <optgroup label={t('aiGroupDefault')}>
                {defaultPreset && <option value={defaultPreset.id}>{defaultPreset.name}</option>}
              </optgroup>
              <optgroup label={t('aiGroupDomestic')}>
                {domesticPresets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              </optgroup>
              <optgroup label={t('aiGroupCustom')}>
                <option value="custom">{t('aiCustom')}</option>
              </optgroup>
            </select>
          </Field>

          {prefs.activeProviderId === 'custom' ? <div className="custom-provider-form stack">
            <h3>{t('aiCustom')}</h3>
            <Field label={t('aiCustomName')}>
              <input value={customDraft.name} maxLength={60} onChange={(event) => setCustomDraft((current) => ({ ...current, name: event.target.value }))} />
            </Field>
            <Field label={t('aiCustomBaseUrl')} required hint="https://api.example.com/v1">
              <input value={customDraft.baseUrl} maxLength={500} inputMode="url" autoCapitalize="none" spellCheck={false} onChange={(event) => setCustomDraft((current) => ({ ...current, baseUrl: event.target.value }))} />
            </Field>
            <Field label={t('aiCustomModelsUrl')} hint="/models">
              <input value={customDraft.modelsUrl ?? ''} maxLength={500} inputMode="url" autoCapitalize="none" spellCheck={false} onChange={(event) => setCustomDraft((current) => ({ ...current, modelsUrl: event.target.value }))} />
            </Field>
            <Field label={t('aiCustomModelId')}>
              <input value={customDraft.modelId ?? ''} maxLength={160} autoCapitalize="none" spellCheck={false} onChange={(event) => setCustomDraft((current) => ({ ...current, modelId: event.target.value }))} />
            </Field>
            <label className="checkbox-row">
              <input type="checkbox" checked={Boolean(customDraft.allowInsecureLocalNetwork)} onChange={(event) => setCustomDraft((current) => ({ ...current, allowInsecureLocalNetwork: event.target.checked }))} />
              <span>{t('aiCustomAllowHttp')}</span>
            </label>
            {customDraft.allowInsecureLocalNetwork && <Notice tone="warn">{t('aiCustomHttpWarning')}</Notice>}
            {customError && <Notice tone="error">{t(customError === 'invalid_url' ? 'aiCustomInvalidUrl' : customError === 'https_required' ? 'aiCustomHttpsRequired' : customError === 'credentials' ? 'aiCustomCredentials' : 'aiRequestFailedError')}</Notice>}
            <Button variant="secondary" onClick={() => void applyCustom()}>{t('aiApplyCustom')}</Button>
          </div> : null}
        </div>}
      </div>
      <Notice tone="warn">{t('aiKeyLocalHint')}</Notice>
    </div>
  </Sheet>
}
