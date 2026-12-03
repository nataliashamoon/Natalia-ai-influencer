import { createContext, useContext, useEffect, useState } from 'react'
import { supabase, isAuthReachable } from '../utils/supabase'

export const SIGN_IN_UNAVAILABLE = 'Sign-in is unavailable right now. Your work is still saved in this browser — try again later.'

const AuthCtx = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null)
      setLoading(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
    })

    return () => subscription.unsubscribe()
  }, [])

  async function signInWithGoogle() {
    if (!(await isAuthReachable())) return { data: null, error: { message: SIGN_IN_UNAVAILABLE } }
    return supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
  }

  function signOut() {
    return supabase.auth.signOut()
  }

  return (
    <AuthCtx.Provider value={{ user, loading, signInWithGoogle, signOut }}>
      {children}
    </AuthCtx.Provider>
  )
}

export function useAuth() {
  return useContext(AuthCtx)
}
