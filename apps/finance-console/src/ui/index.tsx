import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Copy, Info, LoaderCircle, RefreshCw, TriangleAlert, X } from 'lucide-react'
import { useI18n, type MessageKey } from '../i18n'
import { errorInfo } from '../shared/errors'
import { useTheme, themes } from '../shared/theme'

export function Button({ children, variant = 'primary', loading = false, size = 'md', className = '', disabled, type = 'button', block = false, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  loading?: boolean
  size?: 'sm' | 'md' | 'lg'
  block?: boolean
}) {
  return <button type={type} className={`btn btn-${variant} btn-${size} ${block ? 'btn-block' : ''} ${className}`} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
    {loading && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
    {children}
  </button>
}

export function IconButton({ label, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} {...props}>{children}</button>
}

export function Notice({ tone = 'info', title, children, action }: { tone?: 'info' | 'warn' | 'error' | 'success'; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const Icon = tone === 'error' || tone === 'warn' ? TriangleAlert : tone === 'success' ? CheckCircle2 : Info
  return <div className={`notice notice-${tone}`} role={tone === 'error' || tone === 'warn' ? 'alert' : 'status'}>
    <Icon size={18} aria-hidden="true" />
    <div className="notice-body">{title && <strong>{title}</strong>}{children && <div className="notice-text">{children}</div>}</div>
    {action && <div className="notice-action">{action}</div>}
  </div>
}

export function ErrorNotice({ error, fallback, onRetry, retryLabel }: { error: unknown; fallback?: MessageKey; onRetry?: () => void; retryLabel?: string }) {
  const { t } = useI18n()
  const info = errorInfo(error, fallback)
  return <Notice tone="error" title={t(info.key)} action={onRetry ? <Button variant="secondary" size="sm" onClick={onRetry}><RefreshCw size={14} aria-hidden="true" />{retryLabel ?? t('retry')}</Button> : undefined}>
    {info.detail && info.detail !== info.key && <details className="error-detail"><summary>{t('moreInfo')}</summary><code>{info.detail}</code></details>}
  </Notice>
}

export function EmptyState({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return <div className="empty-state">
    {icon && <div className="empty-icon" aria-hidden="true">{icon}</div>}
    <h3>{title}</h3>
    {hint && <p>{hint}</p>}
    {action}
  </div>
}

export function LoadingState({ label }: { label: string }) {
  return <div className="loading-state" role="status"><LoaderCircle size={20} className="spin" aria-hidden="true" /><span>{label}</span></div>
}

export function StateBadge({ state }: { state: 'draft' | 'posted' | 'voided' }) {
  const { t } = useI18n()
  const label = state === 'draft' ? t('stateDraft') : state === 'posted' ? t('statePosted') : t('stateVoided')
  return <span className={`status-badge status-${state}`}><i aria-hidden="true" />{label}</span>
}

export function Field({ label, hint, required, error, children, className = '' }: { label: string; hint?: string; required?: boolean; error?: string; children: ReactNode; className?: string }) {
  return <label className={`field ${className}`}>
    <span className="field-label">{label}{required && <em aria-hidden="true"> *</em>}</span>
    {children}
    {hint && <small className="field-hint">{hint}</small>}
    {error && <small className="field-error" role="alert">{error}</small>}
  </label>
}

export function SectionCard({ title, hint, extra, children, className = '' }: { title?: ReactNode; hint?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>
    {(title || extra) && <header className="card-head"><div>{title && <h2>{title}</h2>}{hint && <p>{hint}</p>}</div>{extra}</header>}
    {children}
  </section>
}

export function Sheet({ open, onClose, title, children, footer, locked = false, className = '' }: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  locked?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!open) return
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const timer = window.setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 0)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !locked) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      if (previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true })
    }
  }, [open, locked, onClose])
  if (!open) return null
  return <div className={`sheet-backdrop ${className}`} onMouseDown={(event) => {
    if (event.target === event.currentTarget && !locked) onClose()
  }}>
    <div ref={panelRef} className="sheet-panel" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <div className="sheet-handle" aria-hidden="true" />
      <header className="sheet-head">
        <h2>{title}</h2>
        {!locked && <IconButton label={t('close')} onClick={onClose}><X size={20} /></IconButton>}
      </header>
      <div className="sheet-body">{children}</div>
      {footer && <footer className="sheet-foot">{footer}</footer>}
    </div>
  </div>
}

export function CopyButton({ value }: { value: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  return <Button variant="ghost" size="sm" onClick={() => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    }).catch(() => {})
  }}><Copy size={14} aria-hidden="true" />{copied ? t('copied') : t('copy')}</Button>
}

export function ThemePicker() {
  const { theme, setTheme } = useTheme()
  const { t } = useI18n()
  return <div className="theme-picker" role="radiogroup" aria-label={t('theme')}>
    {themes.map((entry) => <button key={entry.id} type="button" role="radio" aria-checked={theme === entry.id} aria-label={t(entry.labelKey)} className={`theme-swatch ${theme === entry.id ? 'is-active' : ''}`} title={t(entry.labelKey)} onClick={() => setTheme(entry.id)}>
      <span style={{ background: entry.color }} aria-hidden="true" />
      <small>{t(entry.labelKey)}</small>
    </button>)}
  </div>
}

export function LanguageToggle() {
  const { locale, setLocale, t } = useI18n()
  return <div className="language-toggle" role="group" aria-label={t('language')}>
    <button type="button" className={locale === 'zh-CN' ? 'active' : ''} aria-pressed={locale === 'zh-CN'} onClick={() => setLocale('zh-CN')}>{t('zh')}</button>
    <button type="button" className={locale === 'en' ? 'active' : ''} aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>{t('en')}</button>
  </div>
}

export function InlineSpinner({ label }: { label: string }) {
  return <span className="inline-spinner" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" />{label}</span>
}

export function FormError({ code, map }: { code?: string | null; map: (code: string) => MessageKey }) {
  const { t } = useI18n()
  if (!code) return null
  return <p className="form-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{t(map(code))}</p>
}

export function useSheetLabel(base: string) {
  const id = useId()
  return `${base}-${id}`
}
