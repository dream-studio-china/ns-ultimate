import { Landmark, LogOut, RefreshCw } from 'lucide-react'
import { Button, EmptyState, ErrorNotice, IconButton, LanguageToggle, LoadingState } from '../ui'
import { useI18n } from '../i18n'
import { formatDisplayDate } from '../domain/money'
import type { z } from 'zod'
import type { bookSchema } from '../api/finance'

type Book = z.infer<typeof bookSchema>

export function BookSelect({ books, loading, error, onChoose, onReload, onLogout }: {
  books: Book[]
  loading: boolean
  error: unknown
  onChoose: (id: number) => void
  onReload: () => void
  onLogout: () => void
}) {
  const { t, locale } = useI18n()
  return <main className="book-page">
    <header className="simple-topbar">
      <div className="brand-line"><span className="brand-mark small"><Landmark size={19} /></span><div><strong>{t('appName')}</strong><small>{t('appShort')}</small></div></div>
      <div className="top-actions">
        <LanguageToggle />
        <IconButton label={t('logout')} onClick={onLogout}><LogOut size={19} /></IconButton>
      </div>
    </header>
    <section className="book-content">
      <div className="page-heading">
        <p className="eyebrow">{t('bookPill')}</p>
        <h1>{t('selectBook')}</h1>
        <p>{t('selectBookHint')}</p>
      </div>
      {loading && <LoadingState label={t('loadingBooks')} />}
      {!loading && Boolean(error) && <ErrorNotice error={error} onRetry={onReload} />}
      {!loading && !error && books.length === 0 && <EmptyState icon={<Landmark size={30} />} title={t('noBooks')} hint={t('noBooksHint')} action={<Button variant="secondary" onClick={onReload}><RefreshCw size={15} aria-hidden="true" />{t('refreshBooks')}</Button>} />}
      {!loading && !error && books.length > 0 && <>
        <div className="book-grid">
          {books.map((book) => <article className="book-card card" key={book.id}>
            <div className="book-card-icon" aria-hidden="true"><Landmark size={22} /></div>
            <h2>{book.entity}</h2>
            <dl className="meta-grid">
              <div><dt>{t('bookCurrency')}</dt><dd>{book.currency} · {book.scale}</dd></div>
              <div><dt>{t('openingDate')}</dt><dd>{formatDisplayDate(book.opening_date, locale)}</dd></div>
              <div><dt>{t('bookTimezone')}</dt><dd>{book.timezone}</dd></div>
            </dl>
            <Button block onClick={() => onChoose(book.id)}>{t('chooseBook')}</Button>
          </article>)}
        </div>
        <div className="row-center"><Button variant="ghost" onClick={onReload}><RefreshCw size={15} aria-hidden="true" />{t('refreshBooks')}</Button></div>
      </>}
    </section>
  </main>
}
