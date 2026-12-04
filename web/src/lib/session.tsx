import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ApiError } from '../api/client.ts'
import { getMe } from '../api/learnerApi.ts'
import { RefreshMeContext, SessionContext, type Session } from './sessionContext.ts'

// Loads who is signed in for the whole shell; refresh() reloads it after
// points are earned. A failed refresh keeps what is shown.
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ status: 'loading' })

  useEffect(() => {
    getMe()
      .then((me) => setSession({ status: 'signed-in', me }))
      .catch((err: unknown) =>
        setSession(err instanceof ApiError && err.status === 401 ? { status: 'signed-out' } : { status: 'error' }),
      )
  }, [])

  const refresh = useCallback(() => {
    getMe()
      .then((me) => setSession({ status: 'signed-in', me }))
      .catch(() => undefined)
  }, [])

  return (
    <SessionContext.Provider value={session}>
      <RefreshMeContext.Provider value={refresh}>{children}</RefreshMeContext.Provider>
    </SessionContext.Provider>
  )
}
