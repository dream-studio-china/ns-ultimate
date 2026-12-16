import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConfigProvider } from 'antd-mobile'
import enUS from 'antd-mobile/es/locales/en-US'
import zhCN from 'antd-mobile/es/locales/zh-CN'
import { I18nProvider, useI18n } from './i18n'
import { ThemeProvider } from './shared/theme'
import { App } from './App'
import './styles.css'

function ErrorFallback() {
  const { t } = useI18n()
  return <main className="boot-screen" role="alert">
    <div className="card stack">
      <h1>{t('unexpectedError')}</h1>
      <button type="button" className="btn btn-primary btn-md" onClick={() => window.location.reload()}>{t('reloadPage')}</button>
    </div>
  </main>
}

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) console.error('[finance-console] render error', error, info.componentStack)
  }
  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return <ErrorFallback />
  }
}

function LocalizedConfig({ children }: { children: ReactNode }) {
  const { locale } = useI18n()
  return <ConfigProvider locale={locale === 'en' ? enUS : zhCN}>{children}</ConfigProvider>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <ThemeProvider>
        <ErrorBoundary>
          <LocalizedConfig>
            <App />
          </LocalizedConfig>
        </ErrorBoundary>
      </ThemeProvider>
    </I18nProvider>
  </StrictMode>,
)
