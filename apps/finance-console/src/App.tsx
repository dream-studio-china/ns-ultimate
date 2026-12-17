import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiClient } from './api/client'
import { readBooks, readProfile, type bookSchema } from './api/finance'
import type { z } from 'zod'
import { LoginPage } from './features/Login'
import { BookSelect } from './features/BookSelect'
import { Workspace } from './features/Workspace'
import { AiProviderScope } from './features/AiContext'
import { Button, ErrorNotice, LoadingState, Notice } from './ui'
import { useI18n, type MessageKey } from './i18n'

type Profile = Awaited<ReturnType<typeof readProfile>>
type Book = z.infer<typeof bookSchema>

function queryParam(name: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(name)
  } catch {
    return null
  }
}

function initialBookParam(): number | null {
  const value = queryParam('book')
  if (!value || !/^[1-9][0-9]{0,9}$/.test(value)) return null
  return Number(value)
}

function SignedInApp({ client, profile, onLogout }: { client: ApiClient; profile: Profile; onLogout: () => void }) {
  const [books, setBooks] = useState<Book[]>([])
  const [booksLoading, setBooksLoading] = useState(true)
  const [booksError, setBooksError] = useState<unknown>(null)
  const [selectedBookId, setSelectedBookId] = useState<number | null>(null)
  const initialBook = useRef<number | null>(initialBookParam())
  const openedInitial = useRef(false)

  const loadBooks = useCallback(async (signal?: AbortSignal) => {
    setBooksLoading(true)
    setBooksError(null)
    try {
      const result = await readBooks(client, { signal })
      if (signal?.aborted) return
      setBooks(result)
    } catch (error) {
      if (signal?.aborted) return
      setBooksError(error)
    } finally {
      if (!signal?.aborted) setBooksLoading(false)
    }
  }, [client])

  useEffect(() => {
    const controller = new AbortController()
    void loadBooks(controller.signal)
    return () => { controller.abort() }
  }, [loadBooks])

  useEffect(() => {
    if (booksLoading || booksError || openedInitial.current) return
    openedInitial.current = true
    const wanted = initialBook.current
    if (wanted && books.some((book) => book.id === wanted)) setSelectedBookId(wanted)
  }, [books, booksLoading, booksError])

  const chooseBook = (id: number) => {
    setSelectedBookId(id)
    const url = new URL(window.location.href)
    url.search = ''
    url.searchParams.set('book', String(id))
    window.history.replaceState(null, '', url)
  }

  if (selectedBookId !== null) {
    return <AiProviderScope key={`${profile.uuid}:${selectedBookId}`} userUuid={profile.uuid}>
      <Workspace
        client={client}
        profile={profile}
        bookId={selectedBookId}
        initialScope={queryParam('scope') === 'store' ? 'store' : queryParam('scope') === 'hq' ? 'hq' : null}
        initialStore={queryParam('store')}
        initialPage={queryParam('page')}
        initialJournal={queryParam('journal')}
        onSwitchBook={() => {
          setSelectedBookId(null)
          const url = new URL(window.location.href)
          url.search = ''
          window.history.replaceState(null, '', url)
        }}
        onLogout={onLogout}
      />
    </AiProviderScope>
  }

  return <BookSelect books={books} loading={booksLoading} error={booksError} onChoose={chooseBook} onReload={() => { openedInitial.current = true; void loadBooks() }} onLogout={onLogout} />
}

export function App() {
  const { t } = useI18n()
  const loggingOut = useRef(false)
  const [client] = useState(() => new ApiClient())
  const [signedIn, setSignedIn] = useState(() => client.hasSession())
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState<unknown>(null)
  const [notice, setNotice] = useState<MessageKey | null>(null)
  const [profileNonce, setProfileNonce] = useState(0)

  useEffect(() => {
    client.setExpiredHandler(() => {
      setSignedIn(false)
      setProfile(null)
      setProfileLoading(false)
      setProfileError(null)
      if (!loggingOut.current) setNotice('sessionExpired')
    })
  }, [client])

  useEffect(() => {
    if (!signedIn || profile) return
    const controller = new AbortController()
    setProfileLoading(true)
    setProfileError(null)
    void readProfile(client, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      setProfile(result)
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      setProfileError(error)
    }).finally(() => {
      if (!controller.signal.aborted) setProfileLoading(false)
    })
    return () => { controller.abort() }
  }, [client, profile, profileNonce, signedIn])

  const logout = useCallback(async () => {
    loggingOut.current = true
    try {
      await client.logout()
    } finally {
      loggingOut.current = false
      setSignedIn(false)
      setProfile(null)
      setProfileError(null)
      setNotice(null)
      const url = new URL(window.location.href)
      url.search = ''
      window.history.replaceState(null, '', url)
    }
  }, [client])

  if (!signedIn) {
    return <LoginPage client={client} notice={notice} onSignedIn={() => {
      setNotice(null)
      setProfile(null)
      setSignedIn(true)
      setProfileNonce((value) => value + 1)
    }} />
  }

  if (!profile) {
    if (profileLoading) return <main className="boot-screen"><LoadingState label={t('loadingAccount')} /></main>
    if (profileError) return <main className="boot-screen">
      <Notice tone="error" title={t('accountLoadFailed')}>
        <ErrorNotice error={profileError} onRetry={() => setProfileNonce((value) => value + 1)} />
        <Button variant="secondary" onClick={() => void logout()}>{t('logout')}</Button>
      </Notice>
    </main>
    return <main className="boot-screen"><LoadingState label={t('loadingAccount')} /></main>
  }

  return <SignedInApp client={client} profile={profile} onLogout={() => { void logout() }} />
}
