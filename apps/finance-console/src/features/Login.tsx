import { useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Landmark, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react'
import { ApiError } from '../api/client'
import type { ApiClient } from '../api/client'
import { Button, LanguageToggle, Notice } from '../ui'
import { useI18n, type MessageKey } from '../i18n'
import { useOnline } from '../shared/use-online'

function loginErrorKey(error: unknown): MessageKey {
  if (!(error instanceof ApiError)) return 'loginServiceUnavailable'
  if (error.kind === 'network') return 'networkFailed'
  if (error.kind === 'invalid') return 'invalidResponse'
  if (error.status === 400 || error.status === 422) return 'loginInputRequired'
  if (error.status === 401) return 'loginCredentialsInvalid'
  if (error.status === 403) return 'loginForbidden'
  if (error.status === 429) return 'loginRateLimited'
  return 'loginServiceUnavailable'
}

export function LoginPage({ client, onSignedIn, notice }: { client: ApiClient; onSignedIn: () => void; notice: MessageKey | null }) {
  const { t } = useI18n()
  const online = useOnline()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)
  const lock = useRef(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current) return
    if (!online) { setError('offline'); return }
    if (!identifier.trim() || !password) { setError('loginInputRequired'); return }
    lock.current = true
    setBusy(true)
    setError(null)
    const secret = password
    setPassword('')
    try {
      await client.login(identifier.trim(), secret)
      onSignedIn()
    } catch (cause) {
      setError(loginErrorKey(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <main className="auth-page">
    <div className="auth-lang"><LanguageToggle /></div>
    <section className="auth-brand" aria-hidden="true">
      <div className="brand-mark"><Landmark size={26} /></div>
      <p className="eyebrow">{t('appShort')}</p>
      <h1>{t('appName')}</h1>
      <p className="auth-tagline">{t('tagline')}</p>
      <div className="auth-orbit"><span /><span /><span /></div>
      <p className="auth-foot"><ShieldCheck size={15} />{t('footerSecure')}</p>
    </section>
    <form className="auth-form card" onSubmit={submit} noValidate>
      <div className="auth-heading">
        <p className="eyebrow">{t('welcomeBack')}</p>
        <h2>{t('loginTitle')}</h2>
        <p>{t('loginSubtitle')}</p>
      </div>
      {notice && <Notice tone="warn">{t(notice)}</Notice>}
      {error && <Notice tone="error">{t(error)}</Notice>}
      <label className="field">
        <span className="field-label">{t('identifier')}</span>
        <span className="input-with-icon"><UserRound size={18} aria-hidden="true" /><input required autoComplete="username" value={identifier} placeholder={t('identifier')} disabled={busy} onChange={(event) => setIdentifier(event.target.value)} /></span>
      </label>
      <label className="field">
        <span className="field-label">{t('password')}</span>
        <span className="input-with-icon"><LockKeyhole size={18} aria-hidden="true" /><input required type="password" autoComplete="current-password" value={password} placeholder={t('password')} disabled={busy} onChange={(event) => setPassword(event.target.value)} /></span>
      </label>
      <Button type="submit" size="lg" block loading={busy} disabled={!online}>{busy ? t('loggingIn') : t('login')}<ArrowRight size={17} aria-hidden="true" /></Button>
      <p className="auth-hint"><ShieldCheck size={15} aria-hidden="true" />{t('loginHint')}</p>
    </form>
  </main>
}
