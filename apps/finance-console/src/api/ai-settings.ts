import { z } from 'zod'
import { buildCustomProvider, DEFAULT_PROVIDER_ID, findPresetProvider, type AiProvider, type CustomProviderInput } from '../domain/ai'
import { AI_PREFIX, safeRead, safeRemove, safeWrite, type KeyValueStorage } from '../domain/storage'

const customSchema = z.object({
  name: z.string().max(60),
  baseUrl: z.string().max(500),
  modelsUrl: z.string().max(500).optional(),
  modelId: z.string().max(160).optional(),
  allowInsecureLocalNetwork: z.boolean().optional(),
})

const prefsSchema = z.object({
  activeProviderId: z.string().max(80).default(DEFAULT_PROVIDER_ID),
  keys: z.record(z.string(), z.string()).default({}),
  models: z.record(z.string(), z.string()).default({}),
  custom: customSchema.optional(),
})

export type AiPrefs = z.infer<typeof prefsSchema>

export const EMPTY_AI_PREFS: AiPrefs = { activeProviderId: DEFAULT_PROVIDER_ID, keys: {}, models: {} }

export function aiStorageKey(userUuid: string): string {
  return `${AI_PREFIX}:${userUuid}`
}

export function readAiPrefs(storage: KeyValueStorage | null, userUuid: string): AiPrefs {
  const raw = safeRead(storage, aiStorageKey(userUuid))
  if (!raw) return { ...EMPTY_AI_PREFS, keys: {}, models: {} }
  try {
    const parsed = prefsSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) return { ...EMPTY_AI_PREFS, keys: {}, models: {} }
    return { ...parsed.data, keys: { ...parsed.data.keys }, models: { ...parsed.data.models } }
  } catch {
    return { ...EMPTY_AI_PREFS, keys: {}, models: {} }
  }
}

export function writeAiPrefs(storage: KeyValueStorage | null, userUuid: string, prefs: AiPrefs): boolean {
  return safeWrite(storage, aiStorageKey(userUuid), JSON.stringify(prefs))
}

export function removeAiPrefs(storage: KeyValueStorage | null, userUuid: string): void {
  safeRemove(storage, aiStorageKey(userUuid))
}

export function activeProviderFromPrefs(prefs: AiPrefs): AiProvider | null {
  if (prefs.activeProviderId === 'custom') {
    if (!prefs.custom) return null
    const built = buildCustomProvider(prefs.custom)
    return built.ok ? built.provider : null
  }
  return findPresetProvider(prefs.activeProviderId)
}

export function saveCustomProviderInput(prefs: AiPrefs, input: CustomProviderInput): AiPrefs {
  return {
    ...prefs,
    activeProviderId: 'custom',
    custom: { ...input, name: input.name.trim(), baseUrl: input.baseUrl.trim(), modelsUrl: input.modelsUrl?.trim() || undefined, modelId: input.modelId?.trim() || undefined },
  }
}

export function keyForProvider(prefs: AiPrefs, provider: AiProvider): string {
  return prefs.keys[provider.storageId] ?? ''
}

export function modelForProvider(prefs: AiPrefs, provider: AiProvider): string {
  return prefs.models[provider.storageId] ?? ''
}

export function setProviderKey(prefs: AiPrefs, provider: AiProvider, key: string): AiPrefs {
  return { ...prefs, keys: { ...prefs.keys, [provider.storageId]: key } }
}

export function setProviderModel(prefs: AiPrefs, provider: AiProvider, model: string): AiPrefs {
  return { ...prefs, models: { ...prefs.models, [provider.storageId]: model } }
}

export function clearProviderKey(prefs: AiPrefs, provider: AiProvider): AiPrefs {
  const keys = { ...prefs.keys }
  const models = { ...prefs.models }
  delete keys[provider.storageId]
  delete models[provider.storageId]
  const custom = prefs.custom && provider.kind === 'custom' ? { ...prefs.custom, modelId: undefined } : prefs.custom
  return { ...prefs, keys, models, ...(custom ? { custom } : {}) }
}
