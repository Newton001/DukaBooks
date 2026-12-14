'use client'

import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import { getSupabaseBrowserClient } from '@/lib/supabase/client'
import { Action, Input, Panel } from './operations'

/* Two-step sign-in with an authenticator app (TOTP), through Supabase Auth MFA.
   Once a user turns it on, the app asks for the 6-digit code after the password,
   and the server refuses requests from a session that skipped it. */

type Gate = 'checking' | 'need' | 'ok'

/** Whether this session still has to enter its two-step code. */
export function useMfaGate(user: User | null) {
  const [state, S] = useState<Gate>('checking')
  const [tick, T] = useState(0)
  useEffect(() => {
    let alive = true
    if (!user) {
      S('ok')
      return
    }
    S('checking')
    getSupabaseBrowserClient()
      .auth.mfa.getAuthenticatorAssuranceLevel()
      .then(({ data }: { data: any }) => {
        if (alive) S(data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2' ? 'need' : 'ok')
      })
      .catch(() => alive && S('ok'))
    return () => {
      alive = false
    }
  }, [user?.id, tick])
  return { state, recheck: () => T((n) => n + 1) }
}

export function MfaChallenge({ onDone, onLogout }: { onDone: () => void; onLogout: () => void }) {
  const [code, C] = useState('')
  const [error, E] = useState('')
  const [busy, B] = useState(false)
  return (
    <form
      className="card mx-auto max-w-md space-y-4 p-8"
      onSubmit={async (e) => {
        e.preventDefault()
        B(true)
        E('')
        try {
          const c = getSupabaseBrowserClient()
          const f = await c.auth.mfa.listFactors()
          const factor = f.data?.totp?.find((x: any) => x.status === 'verified')
          if (!factor) throw Error('No authenticator is set up for this account.')
          const r = await c.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.replace(/\s/g, '') })
          if (r.error) throw Error('That code did not work. Check the time on your phone and try the newest code.')
          onDone()
        } catch (err) {
          E(err instanceof Error ? err.message : 'Could not verify the code.')
        } finally {
          B(false)
        }
      }}
    >
      <ShieldCheck size={36} aria-hidden />
      <h2 className="text-xl font-semibold">Two-step sign-in</h2>
      <p className="muted">Open your authenticator app and enter the 6-digit code for Duka Books.</p>
      <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e: any) => C(e.target.value)} autoFocus />
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Action type="submit" disabled={busy || code.replace(/\s/g, '').length < 6}>
          {busy ? 'Checking…' : 'Continue'}
        </Action>
        <Action type="button" onClick={onLogout}>
          Log out
        </Action>
      </div>
    </form>
  )
}

/** Account page: turn two-step sign-in on or off. */
export function TwoStepSettings() {
  const c = getSupabaseBrowserClient()
  const [on, On] = useState<{ id: string } | null | undefined>(undefined)
  const [enroll, En] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, C] = useState('')
  const [error, E] = useState('')
  const [note, N] = useState('')
  const [busy, B] = useState(false)
  async function load() {
    const f = await c.auth.mfa.listFactors()
    On(f.data?.totp?.find((x: any) => x.status === 'verified') || null)
  }
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  async function act(fn: () => Promise<void>) {
    B(true)
    E('')
    N('')
    try {
      await fn()
    } catch (e) {
      E(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      B(false)
    }
  }
  return (
    <Panel title="Two-step sign-in">
      <p className="text-sm muted">
        Protect your books with a second step: after your password, enter a 6-digit code from an authenticator app such as
        Google Authenticator or Microsoft Authenticator. Strongly recommended for owners.
      </p>
      {on === undefined ? (
        <p className="muted">Checking…</p>
      ) : on ? (
        <>
          <p className="notice">Two-step sign-in is on for this account.</p>
          <Action
            disabled={busy}
            onClick={() =>
              act(async () => {
                if (!window.confirm('Turn off two-step sign-in? Your account will be protected by your password only.')) return
                const r = await c.auth.mfa.unenroll({ factorId: on.id })
                if (r.error) throw Error('Could not turn it off. Sign out and in again with your code, then retry.')
                await c.auth.refreshSession()
                await load()
                N('Two-step sign-in is off.')
              })
            }
          >
            Turn off
          </Action>
        </>
      ) : enroll ? (
        <div className="space-y-3">
          <p>1. Scan this code with your authenticator app (or type the key below).</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enroll.qr} alt="Authenticator setup code" width={180} height={180} className="rounded-lg bg-white p-2" />
          <p className="text-sm" data-no-translate>
            Key: <code>{enroll.secret}</code>
          </p>
          <p>2. Enter the 6-digit code the app shows.</p>
          <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e: any) => C(e.target.value)} />
          <div className="flex gap-2">
            <Action
              disabled={busy || code.replace(/\s/g, '').length < 6}
              onClick={() =>
                act(async () => {
                  const r = await c.auth.mfa.challengeAndVerify({ factorId: enroll.id, code: code.replace(/\s/g, '') })
                  if (r.error) throw Error('That code did not work. Try the newest code from the app.')
                  En(null)
                  C('')
                  await load()
                  N('Two-step sign-in is on. You will be asked for a code each time you sign in.')
                })
              }
            >
              Turn on
            </Action>
            <Action onClick={() => act(async () => { await c.auth.mfa.unenroll({ factorId: enroll.id }); En(null) })}>Cancel</Action>
          </div>
        </div>
      ) : (
        <Action
          disabled={busy}
          onClick={() =>
            act(async () => {
              // Clear any half-finished setup first, then start a new one.
              const f = await c.auth.mfa.listFactors()
              for (const x of f.data?.all || []) if (x.status !== 'verified') await c.auth.mfa.unenroll({ factorId: x.id })
              const r = await c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Duka Books ' + Date.now().toString(36) })
              if (r.error || !r.data) throw Error(r.error?.message || 'Could not start two-step setup.')
              En({ id: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret })
            })
          }
        >
          Set up two-step sign-in
        </Action>
      )}
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {note && <p className="notice">{note}</p>}
    </Panel>
  )
}
