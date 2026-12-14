'use client'
import { useEffect, useRef, useState } from 'react'
import { User, Session, AuthChangeEvent } from '@supabase/supabase-js'
import { getSupabaseBrowserClient } from '@/lib/supabase/client'
import { Book, ModuleProps } from '@/lib/duka/types'
import { loadBook, saveBook, SavedBook } from '@/lib/duka/store'
import { clearCache, isOffline, readCache, rebase, writeCache } from '@/lib/duka/offline'
import { replay, todayStr, num, fmt, addDaysStr } from '@/lib/duka/engine'
import {
  Bell,
  BookOpen,
  ChartPie,
  ChevronDown,
  CircleUser,
  CloudCheck,
  CloudOff,
  CreditCard,
  Ellipsis,
  Factory,
  HandCoins,
  House,
  Landmark,
  LogOut,
  Menu as MenuIcon,
  Moon,
  NotebookPen,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  ShoppingBag,
  ChartColumn,
  Store,
  Sun,
  TrendingUp,
  Truck,
  UserRound,
  Users,
  Wallet,
} from 'lucide-react'
import { Overview } from './dashboard'
import { Deni } from './deni'
import { YearEnd } from './expenses'
import { Purchases } from './purchasing'
import { LangSwitch } from './lang'
import { MfaChallenge, TwoStepSettings, useMfaGate } from './mfa'
import { Analytics, OwnerControls } from './insights'
import { riskChecks } from '@/lib/duka/insights'
import { dueRecurring, expiryLots } from '@/lib/duka/money'
import { dueDepreciation, dueExpenses } from '@/lib/duka/assets'
import {
  Stock,
  Money,
  Contacts,
  Employees,
  Payroll,
  Manufacturing,
  Notes,
  Panel,
  Action,
  Input,
} from './operations'
import { Settings } from './settings'
import { Accounting } from './accounting'
import { POS, Sales } from './sales'
import { exportBackup } from '@/lib/duka/exports'
import { BusinessAccess, tenantRequest } from '@/lib/duka/tenant-client'
import { BusinessTools, Cashier, InviteAccept } from './business'
import { Billing } from './billing'
import type { Entitlements } from '@/lib/duka/entitlements'
// [id, sidebar label, page title, icon]
const modules: [string, string, string, typeof House][] = [
  ['home', 'Home', 'Overview', House],
  ['pos', 'Point of sale', 'Point of sale', ShoppingBag],
  ['sales', 'Sales', 'Sales & invoices', ChartColumn],
  ['stock', 'Inventory', 'Inventory', Package],
  ['purchases', 'Purchases', 'Purchases & suppliers', Truck],
  ['contacts', 'Contacts', 'Customers & suppliers', Users],
  ['deni', 'Deni', 'Customer debts (Deni)', HandCoins],
  ['money', 'Banking', 'Money movements', Landmark],
  ['accounting', 'Reports', 'Accounting & reports', ChartPie],
  ['analytics', 'Analytics', 'Business analytics', TrendingUp],
  ['controls', 'Owner controls', 'Owner controls', ShieldCheck],
  ['employees', 'Employees', 'Employees', UserRound],
  ['payroll', 'Payroll', 'Payroll', Wallet],
  ['manufacturing', 'Manufacturing', 'Manufacturing', Factory],
  ['notes', 'Notes', 'Notes & reminders', NotebookPen],
  ['settings', 'Settings', 'Business settings', SettingsIcon],
  ['billing', 'Billing', 'Billing', CreditCard],
  ['account', 'Your account', 'Your account', CircleUser],
]
// Sidebar groups; a module the owner hides in Settings drops out, and empty groups disappear.
const NAV_GROUPS: [string, string[]][] = [
  ['Overview', ['home', 'analytics', 'notes']],
  ['Sell', ['pos', 'sales', 'deni']],
  ['Stock', ['stock', 'purchases', 'manufacturing']],
  ['People', ['contacts', 'employees', 'payroll']],
  ['Money', ['money', 'accounting']],
  ['Administration', ['controls', 'settings', 'billing', 'account']],
]
/** Supabase auth errors in plain words; the email rate limit is the common one during testing. */
function authMessage(e: unknown) {
  const m = e instanceof Error ? e.message : ''
  if (/rate limit/i.test(m))
    return 'Too many emails were sent from Duka Books in the last hour (sign-up and password links). Please wait about an hour and try again.'
  if (/invalid login credentials/i.test(m)) return 'Wrong email or password.'
  if (/email not confirmed/i.test(m)) return 'Confirm your email first: open the link we sent you, then sign in.'
  return m || 'Could not continue. Please try again.'
}
const initials = (s: string) =>
  s
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('')
export default function DukaApp() {
  const [user, U] = useState<User | null>(null),
    [ready, Ready] = useState(false),
    [saved, Saved] = useState<SavedBook | null>(null),
    [error, E] = useState(''),
    [status, Status] = useState(''),
    [busy, B] = useState(false),
    [mod, M] = useState('home'),
    [menu, Menu] = useState(false),
    [bell, Bell_] = useState(false),
    [dark, Dark] = useState(false),
    [recovery, Recovery] = useState(false),
    [loggingOut, LoggingOut] = useState(false),
    [businesses, Businesses] = useState<BusinessAccess[]>([]),
    [businessId, BusinessId] = useState(''),
    [invite, Invite] = useState(''),
    [online, Online] = useState(true),
    [closed, Closed] = useState<string[]>([]),
    [pending, Pending] = useState(false)
  const [entitlements, SetEntitlements] = useState<Entitlements | null>(null),
    [planUsage, SetPlanUsage] = useState<{ monthly_sales: number; users: number } | null>(null),
    [planError, SetPlanError] = useState('')
  const mfa = useMfaGate(user)
  const business = businesses.find((b) => b.id === businessId)
  // Owners and accountants open the books; accountants only read.
  const reader = business?.role === 'owner' || business?.role === 'accountant'
  const readOnly = business?.role === 'accountant'
  const current = useRef<SavedBook | null>(null),
    owner = useRef<string | null>(null),
    saving = useRef(false),
    // `base` is the last copy the server confirmed; `current` may hold offline changes on top of it.
    base = useRef<SavedBook | null>(null),
    pendingRef = useRef(false)
  const c = getSupabaseBrowserClient()
  useEffect(() => {
    let alive = true
    if (new URLSearchParams(location.search).get('auth') === 'recovery') Recovery(true)
    c.auth.getUser().then(async ({ data, error }: { data: { user: User | null }; error: any }) => {
      // Offline, the server cannot confirm the user: fall back to the session saved on this device.
      let u = data.user
      if (!u && error && !navigator.onLine) u = (await c.auth.getSession()).data.session?.user || null
      if (alive) {
        U(u)
        Ready(true)
      }
    })
    const { data } = c.auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) => {
      if (!alive) return
      U(session?.user || null)
      if (event === 'PASSWORD_RECOVERY') Recovery(true)
      Ready(true)
    })
    Dark(localStorage.getItem('duka-theme') === 'dark')
    // The service worker lets the app open offline. Production only: it would cache dev builds.
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production')
      navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    return () => {
      alive = false
      data.subscription.unsubscribe()
    }
  }, [c])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('duka-theme', dark ? 'dark' : 'light')
  }, [dark])
  async function listBusinesses() {
    try {
      const r = await tenantRequest('businesses')
      try {
        localStorage.setItem('duka-biz:' + user?.id, JSON.stringify(r.businesses))
      } catch {}
      Businesses(r.businesses)
      BusinessId((id) =>
        r.businesses.some((b: BusinessAccess) => b.id === id) ? id : r.businesses[0]?.id || '',
      )
    } catch (e) {
      if (isOffline(e)) {
        // Keep working with the businesses this device already knows.
        let known: BusinessAccess[] = []
        try {
          known = JSON.parse(localStorage.getItem('duka-biz:' + user?.id) || '[]')
        } catch {}
        Businesses((list) => (list.length ? list : known))
        BusinessId((id) => id || known[0]?.id || '')
        return
      }
      current.current = null
      Saved(null)
      Businesses([])
      E(e instanceof Error ? e.message : 'Could not load businesses.')
    }
  }
  useEffect(() => {
    current.current = null
    Saved(null)
    Businesses([])
    BusinessId('')
    const token = new URLSearchParams(location.hash.slice(1)).get('invite')
    if (token) Invite(token)
    // Wait for the two-step code before asking the server for anything.
    if (user && mfa.state === 'ok') void listBusinesses()
  }, [user?.id, mfa.state])
  useEffect(() => {
    if (!user) return
    const check = () => void listBusinesses()
    window.addEventListener('focus', check)
    const timer = setInterval(check, 30000)
    return () => {
      window.removeEventListener('focus', check)
      clearInterval(timer)
    }
  }, [user?.id])
  useEffect(() => {
    let alive = true
    SetEntitlements(null)
    SetPlanUsage(null)
    SetPlanError('')
    if (!user || !reader) return
    const check = async () => {
      try {
        const r = await tenantRequest('entitlements', business.id)
        if (alive) {
          SetEntitlements(r.entitlements)
          SetPlanUsage(r.usage)
          SetPlanError('')
        }
      } catch (e) {
        if (isOffline(e)) return
        if (alive) {
          SetEntitlements(null)
          SetPlanUsage(null)
          SetPlanError('Plan details unavailable. Refresh to retry; your records are safe.')
        }
      }
    }
    void check()
    window.addEventListener('focus', check)
    const timer = setInterval(check, 30000)
    return () => {
      alive = false
      window.removeEventListener('focus', check)
      clearInterval(timer)
    }
  }, [user?.id, business?.id, business?.role])
  async function refresh() {
    if (!user || !business || !reader) return
    E('')
    B(true)
    const scope = user.id + ':' + business.id
    const cached = await readCache(scope)
    try {
      const next = await loadBook(business.id)
      if (owner.current !== scope) return
      if (cached?.pending) {
        // Offline changes from an earlier visit: start from them and sync.
        base.current = cached.base
        current.current = { book: cached.local, revision: cached.base.revision }
        pendingRef.current = true
        Pending(true)
        Saved(current.current)
        B(false)
        await sync()
        return
      }
      base.current = next
      current.current = next
      pendingRef.current = false
      Pending(false)
      Saved(next)
      void writeCache(scope, { base: next, local: next.book, pending: false, savedAt: Date.now() })
    } catch (e) {
      if (isOffline(e) && cached && owner.current === scope) {
        base.current = cached.base
        current.current = { book: cached.local, revision: cached.base.revision }
        pendingRef.current = cached.pending
        Pending(cached.pending)
        Saved(current.current)
        Status('You are offline. Showing the copy of your books saved on this device.')
        return
      }
      current.current = null
      Saved(null)
      E(
        isOffline(e)
          ? 'You are offline and these books have not been opened on this device yet. Connect once to keep a copy here.'
          : e instanceof Error
            ? e.message
            : 'Could not load books.',
      )
    } finally {
      B(false)
    }
  }
  function keepLocal(book: Book) {
    const scope = owner.current
    if (!scope || !base.current) return
    current.current = { book, revision: base.current.revision }
    pendingRef.current = true
    Pending(true)
    Saved(current.current)
    void writeCache(scope, { base: base.current, local: book, pending: true, savedAt: Date.now() })
  }
  async function sync() {
    const id = business?.id,
      scope = owner.current
    if (!id || !scope || !pendingRef.current || saving.current || !current.current || !base.current) return
    if (!navigator.onLine) return
    saving.current = true
    B(true)
    try {
      const local = current.current.book
      let next: SavedBook,
        conflicts = 0
      try {
        next = await saveBook(id, local, base.current.revision)
      } catch (e) {
        if (isOffline(e)) return
        if ((e as any)?.status !== 409) throw e
        // Another device saved while this one was offline: merge onto the newer copy.
        const server = await loadBook(id)
        const merged = rebase(server.book, base.current.book, local)
        conflicts = merged.conflicts
        next = await saveBook(id, merged.book, server.revision)
      }
      if (owner.current !== scope) return
      base.current = next
      current.current = next
      pendingRef.current = false
      Pending(false)
      Saved(next)
      void writeCache(scope, { base: next, local: next.book, pending: false, savedAt: Date.now() })
      Status(
        conflicts
          ? `Back online: changes synced. ${conflicts} record(s) were also changed on another device; that device’s version was kept.`
          : 'Back online: changes made offline are synced.',
      )
    } catch (e) {
      E(
        'Could not sync the changes made offline: ' +
          (e instanceof Error ? e.message : 'unknown error') +
          ' They are still kept on this device.',
      )
    } finally {
      saving.current = false
      B(false)
    }
  }
  // Live updates: pick up changes saved on another device within about ten seconds.
  useEffect(() => {
    if (!user || !reader || !business) return
    const id = business.id,
      scope = user.id + ':' + id
    let alive = true
    const check = async () => {
      if (!alive || document.visibilityState !== 'visible' || !navigator.onLine) return
      if (pendingRef.current || saving.current || !current.current || owner.current !== scope) return
      try {
        const r = await tenantRequest('revision', id)
        const known = current.current?.revision ?? 0
        if (!alive || !(Number(r.revision) > known) || pendingRef.current || saving.current) return
        const next = await loadBook(id)
        if (!alive || owner.current !== scope || pendingRef.current || saving.current) return
        base.current = next
        current.current = next
        Saved(next)
        void writeCache(scope, { base: next, local: next.book, pending: false, savedAt: Date.now() })
      } catch {}
    }
    const timer = setInterval(check, 10000)
    window.addEventListener('focus', check)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [user?.id, business?.id, reader])
  const syncRef = useRef(sync)
  syncRef.current = sync
  useEffect(() => {
    const up = () => {
      Online(true)
      void syncRef.current()
    }
    const down = () => Online(false)
    Online(navigator.onLine)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    const timer = setInterval(() => pendingRef.current && void syncRef.current(), 30000)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
      clearInterval(timer)
    }
  }, [])
  useEffect(() => {
    owner.current = user && business ? user.id + ':' + business.id : null
    current.current = null
    Saved(null)
    M('home')
    if (user && reader) void refresh()
  }, [user?.id, business?.id, business?.role])
  async function replace(book: Book) {
    if (saving.current) throw Error('A save is already in progress. Please wait.')
    if (!user || !current.current) throw Error('Sign in and load your books first.')
    const id = business?.id
    if (readOnly) throw Error('Accountant access is read-only. Ask the owner to make changes.')
    if (!id || business?.role !== 'owner') throw Error('Owner access required.')
    saving.current = true
    B(true)
    E('')
    const scope = user.id + ':' + id
    let offline = pendingRef.current || !navigator.onLine
    try {
      if (!offline) {
        try {
          const next = await saveBook(id, book, current.current.revision)
          if (owner.current !== scope) throw Error('Account changed while saving.')
          base.current = next
          current.current = next
          Saved(next)
          void writeCache(scope, { base: next, local: next.book, pending: false, savedAt: Date.now() })
          Status('Saved to your private books')
        } catch (e) {
          if (!isOffline(e)) throw e
          offline = true
        }
      }
      if (offline) {
        if (owner.current !== scope) throw Error('Account changed while saving.')
        keepLocal(book)
        Status('Saved on this device. It will sync when you are back online.')
      }
    } catch (e) {
      E(e instanceof Error ? e.message : 'Could not save.')
      throw e
    } finally {
      saving.current = false
      B(false)
    }
    if (offline && navigator.onLine) void sync()
  }
  async function mutate(change: (b: Book) => void, message?: string) {
    if (!current.current) throw Error('Books are still loading.')
    const draft = structuredClone(current.current.book)
    change(draft)
    await replace(draft)
    Status(pendingRef.current ? (message || 'Saved') + ' · on this device, will sync when online' : message || 'Saved')
  }
  async function logout() {
    if (saving.current || busy || loggingOut) return
    if (
      pendingRef.current &&
      !window.confirm(
        'Some changes on this device have not synced yet. Logging out now deletes them. Connect to the internet first to keep them. Log out anyway?',
      )
    )
      return
    LoggingOut(true)
    E('')
    try {
      const { error } = await c.auth.signOut()
      if (error) throw error
      await clearCache()
      pendingRef.current = false
      Pending(false)
      base.current = null
      owner.current = null
      current.current = null
      Saved(null)
      U(null)
      Recovery(false)
      Menu(false)
      M('home')
      Status('')
      sessionStorage.removeItem('duka-recovery')
    } catch (e) {
      E(e instanceof Error ? e.message : 'Could not log out. Please try again.')
    } finally {
      LoggingOut(false)
    }
  }
  useEffect(() => {
    try {
      Closed(JSON.parse(localStorage.getItem('duka-nav-closed') || '[]'))
    } catch {}
  }, [])
  function toggleGroup(g: string) {
    const next = closed.includes(g) ? closed.filter((x) => x !== g) : [...closed, g]
    Closed(next)
    try {
      localStorage.setItem('duka-nav-closed', JSON.stringify(next))
    } catch {}
  }
  function go(m: string) {
    M(m)
    Menu(false)
    Status('')
  }
  const p: ModuleProps | null =
    saved && reader && business
      ? { book: saved.book, R: replay(saved.book), mutate, replace, go, busy, notify: Status, businessId: business.id }
      : null
  if (!ready)
    return (
      <div className="auth-page">
        <div className="card p-8">Opening Duka Books…</div>
      </div>
    )
  if (!user) return <Auth key="auth" />
  if (mfa.state !== 'ok')
    return (
      <div className="auth-page">
        {mfa.state === 'checking' ? (
          <div className="card p-8">Opening Duka Books…</div>
        ) : (
          <MfaChallenge onDone={mfa.recheck} onLogout={() => void logout()} />
        )}
      </div>
    )
  if (recovery)
    return (
      <div className="auth-page">
        <PasswordRecovery
          done={() => {
            sessionStorage.removeItem('duka-recovery')
            history.replaceState(null, '', '/')
            Recovery(false)
          }}
        />
      </div>
    )
  const switcher = (
    <div className="flex flex-wrap items-center gap-3">
      <label>
        Business{' '}
        <select
          data-no-translate
          aria-label="Choose business"
          disabled={busy}
          value={businessId}
          onChange={(e) => {
            current.current = null
            Saved(null)
            BusinessId(e.target.value)
          }}
        >
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} · {b.role}
            </option>
          ))}
        </select>
      </label>
      <Action
        disabled={busy}
        onClick={async () => {
          const name = prompt('New business name')
          if (!name) return
          try {
            const r = await tenantRequest('create', undefined, { name })
            await listBusinesses()
            BusinessId(r.id)
          } catch (e) {
            E(e instanceof Error ? e.message : 'Could not create business.')
          }
        }}
      >
        New business
      </Action>
    </div>
  )
  if (invite)
    return (
      <div className="auth-page">
        <div className="card p-8">
          <InviteAccept
            token={invite}
            onAccepted={() => {
              Invite('')
              history.replaceState(null, '', '/')
              void listBusinesses()
            }}
          />
          <Action
            onClick={() => {
              Invite('')
              history.replaceState(null, '', '/')
            }}
          >
            Back to businesses
          </Action>
        </div>
      </div>
    )
  if (!business || business.role === 'staff')
    return (
      <div className="p-4 md:p-8 space-y-6">
        <header className="flex flex-wrap justify-between gap-4">
          <h1>Duka Books</h1>
          {switcher}
          <LangSwitch />
          <Action onClick={logout}>Log out</Action>
        </header>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        {business ? (
          <Cashier key={user.id + business.id} business={business} userId={user.id} />
        ) : (
          <Panel title="Your businesses">
            <p>Select or create a business to continue.</p>
            <Action onClick={listBusinesses}>Refresh businesses</Action>
          </Panel>
        )}
      </div>
    )
  const ACCOUNTANT_MODULES = ['home', 'analytics', 'deni', 'stock', 'purchases', 'contacts', 'money', 'accounting', 'payroll', 'controls', 'account']
  const visible = modules.filter(
    ([id]) =>
      (!readOnly || ACCOUNTANT_MODULES.includes(id)) &&
      (['account', 'settings', 'billing'].includes(id) || p?.book.settings.modules?.[id] !== false),
  )
  const page = modules.find((m) => m[0] === mod)
  const alerts = p
    ? [
        ...(entitlements?.features.low_stock_alerts
          ? p.book.items
              .filter((i) => !i.raw && num(p.R.qty[i.id]) <= num(i.reorder))
              .map((i) => ({ id: 'low' + i.id, text: `${i.name}: ${num(p.R.qty[i.id])} ${i.unit} left`, go: 'stock' }))
          : []),
        ...p.book.notes
          .filter((n) => !n.done && n.due && n.due <= todayStr())
          .map((n) => ({ id: 'note' + n.id, text: `${n.text || n.note} (due ${n.due})`, go: 'notes' })),
        ...expiryLots(p.book, p.R)
          .filter((l) => l.days <= 30)
          .slice(0, 8)
          .map((l) => ({
            id: 'exp' + l.no + l.item,
            text: `${p.book.items.find((i) => i.id === l.item)?.name}: ${l.qty} ${l.days < 0 ? 'expired' : `expire in ${l.days} days`}`,
            go: 'stock',
          })),
        ...(() => {
          const high = riskChecks(p.book, p.R, addDaysStr(todayStr(), -6), todayStr()).filter((r) => r.level === 'high')
          return high.length ? [{ id: 'risk', text: `${high.length} high-risk item(s) this week to check`, go: 'controls' }] : []
        })(),
        ...(dueExpenses(p.book).length
          ? [{ id: 'recexp', text: `${dueExpenses(p.book).length} recurring expense(s) due to post`, go: 'money' }]
          : []),
        ...(dueDepreciation(p.book).length
          ? [{ id: 'depr', text: `Depreciation for ${dueDepreciation(p.book).length} month(s) is due to post`, go: 'money' }]
          : []),
        ...(dueRecurring(p.book).length
          ? [{ id: 'recurring', text: `${dueRecurring(p.book).length} recurring invoice(s) due to raise`, go: 'sales' }]
          : []),
        ...(p.book.laybys || [])
          .filter((l: any) => l.status === 'open' && l.due < todayStr())
          .map((l: any) => ({ id: 'lb' + l.id, text: `Lipa Pole Pole ${l.no} for ${l.customer} is past its date`, go: 'sales' })),
      ]
    : []
  const overQuota =
    !!entitlements &&
    !!p &&
    ((entitlements.max_products !== null && p.book.items.length > entitlements.max_products) ||
      (entitlements.max_users !== null && (planUsage?.users || 0) > entitlements.max_users) ||
      (entitlements.max_monthly_sales !== null && (planUsage?.monthly_sales || 0) >= entitlements.max_monthly_sales) ||
      (!entitlements.features.multiple_branches && p.book.whs.length > 1))
  const showPlan = !!planError || overQuota || entitlements?.status === 'trialing' || entitlements?.status === 'expired'
  return (
    <div className="app-shell">
      <aside className={'sidebar ' + (menu ? 'open' : '')}>
        <a className="brand" href="/">
          <BookOpen size={30} strokeWidth={2.2} aria-hidden />
          Duka Books
        </a>
        <div className="biz-switch">
          <Store size={20} aria-hidden />
          <select
            data-no-translate
            aria-label="Choose business"
            disabled={busy}
            value={businessId}
            onChange={(e) => {
              current.current = null
              Saved(null)
              BusinessId(e.target.value)
            }}
          >
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <ChevronDown size={18} aria-hidden />
        </div>
        <button
          type="button"
          className="new-biz"
          disabled={busy}
          onClick={async () => {
            const name = prompt('New business name')
            if (!name) return
            try {
              const r = await tenantRequest('create', undefined, { name })
              await listBusinesses()
              BusinessId(r.id)
            } catch (e) {
              E(e instanceof Error ? e.message : 'Could not create business.')
            }
          }}
        >
          <Plus size={14} aria-hidden /> New business
        </button>
        <nav>
          {NAV_GROUPS.map(([group, ids]) => {
            const items = visible.filter(([id]) => ids.includes(id))
            if (!items.length) return null
            const shut = closed.includes(group) && !items.some(([id]) => id === mod)
            return (
              <div key={group} className="nav-group">
                <button
                  type="button"
                  className="nav-group-head"
                  aria-expanded={!shut}
                  onClick={() => toggleGroup(group)}
                >
                  {group}
                  <ChevronDown size={15} aria-hidden className={shut ? '-rotate-90' : ''} />
                </button>
                {!shut &&
                  items.map(([id, label, , Icon]) => (
                    <button key={id} onClick={() => go(id)} className={mod === id ? 'active' : ''}>
                      <Icon size={21} aria-hidden />
                      {label}
                    </button>
                  ))}
              </div>
            )
          })}
        </nav>
        <div className="sidebar-foot">
          {entitlements && (
            <button className="plan-chip" onClick={() => go('billing')}>
              {entitlements.name} plan · Manage
            </button>
          )}
          <small>{user.email}</small>
          <button type="button" className="logout" disabled={busy || loggingOut} onClick={logout}>
            <LogOut size={16} aria-hidden /> {loggingOut ? 'Logging out…' : 'Log out'}
          </button>
        </div>
      </aside>
      {menu && <button className="scrim" aria-label="Close menu" onClick={() => Menu(false)} />}
      <div className="workspace">
        <header className="topbar">
          <button className="icon-btn mobile-menu" onClick={() => Menu(!menu)} aria-label="Open navigation">
            <MenuIcon size={22} />
          </button>
          {p ? <GlobalSearch p={p} /> : <div className="flex-1" />}
          <div className="topbar-right">
            <span className={'sync-pill ' + (busy ? 'busy' : !online || pending ? 'offline' : '')} role="status">
              {busy ? (
                <RefreshCw size={17} className="spin" aria-hidden />
              ) : !online || pending ? (
                <CloudOff size={17} aria-hidden />
              ) : (
                <CloudCheck size={17} aria-hidden />
              )}
              {busy ? 'Syncing' : !online ? 'Offline' : pending ? 'Not synced yet' : 'Synced'}
            </span>
            <LangSwitch />
            <button className="icon-btn theme-btn" aria-label="Toggle light or dark theme" onClick={() => Dark(!dark)}>
              {dark ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            <div className="relative">
              <button
                className="icon-btn"
                aria-label={`Notifications (${alerts.length})`}
                aria-expanded={bell}
                onClick={() => Bell_(!bell)}
              >
                <Bell size={21} />
                {alerts.length > 0 && <span className="bell-dot" />}
              </button>
              {bell && (
                <div className="popover" role="dialog" aria-label="Notifications">
                  <strong>Notifications</strong>
                  {alerts.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => {
                        Bell_(false)
                        go(a.go)
                      }}
                    >
                      {a.text}
                    </button>
                  ))}
                  {!alerts.length && <p className="muted">You are all caught up.</p>}
                </div>
              )}
            </div>
            <button className="avatar" onClick={() => go('account')} aria-label="Your account">
              {initials(String(user.user_metadata?.full_name || user.email || '?'))}
            </button>
          </div>
        </header>
        <main className="main-content">
          {readOnly && (
            <div className="notice" role="status">
              Accountant access: you can view the books, reports and exports. Changes are made by the owner.
            </div>
          )}
          {mod !== 'home' && (
            <div className="page-heading">
              <h1>{page?.[2]}</h1>
            </div>
          )}
          {error && (
            <div role="alert" className="notice error">
              <p>{error}</p>
              <Action disabled={busy} onClick={refresh}>
                Refresh books
              </Action>
              {p && <Action onClick={() => exportBackup(p.book)}>Download current backup</Action>}
            </div>
          )}
          {status && (
            <div className="notice" role="status">
              {status}
              <button onClick={() => Status('')} aria-label="Dismiss message">
                ×
              </button>
            </div>
          )}
          {showPlan && (
            <div className="notice" role="status">
              <div>
                <strong>{entitlements ? entitlements.name + ' plan' : 'Your subscription'}</strong>
                <p>
                  {planError ||
                    (entitlements?.status === 'trialing'
                      ? `Trial: ${Math.max(0, Math.ceil((new Date(entitlements.current_period_end || '').getTime() - Date.now()) / 86400000))} days left. Then Free limits apply unless paid.`
                      : entitlements?.status === 'expired'
                        ? 'Your paid period ended. Free limits apply; existing data is preserved.'
                        : '')}
                </p>
                {overQuota && (
                  <p>
                    Plan quota reached or exceeded. Upgrade before creating more records, or reduce usage where
                    possible. Viewing, corrections and recovery downloads remain available.
                  </p>
                )}
                {entitlements && (
                  <p className="muted">
                    Products: {p?.book.items.length ?? '—'} / {entitlements.max_products ?? 'unlimited'} · Sales
                    this month: {planUsage?.monthly_sales ?? '—'} / {entitlements.max_monthly_sales ?? 'unlimited'}{' '}
                    · Users: {planUsage?.users ?? '—'} / {entitlements.max_users ?? 'unlimited'}
                  </p>
                )}
              </div>
              <Action onClick={() => go('billing')}>Manage billing</Action>
              {p && <Action onClick={() => exportBackup(p.book)}>Download recovery backup</Action>}
            </div>
          )}
          {mod === 'settings' && !p ? (
            <BusinessTools business={business} onChanged={listBusinesses} />
          ) : mod === 'billing' ? (
            <Billing business={business} />
          ) : !p ? (
            <Panel title={error ? 'Books unavailable' : 'Loading your private books'}>
              <p>
                {error ? 'Use Refresh books to try again.' : 'Please wait while we securely open your workspace.'}
              </p>
              <Action disabled={busy || loggingOut} onClick={logout}>
                {loggingOut ? 'Logging out…' : 'Log out'}
              </Action>
            </Panel>
          ) : (
            <>
              {mod === 'home' && <Overview {...p} lowStock={!!entitlements?.features.low_stock_alerts} />}
              {mod === 'pos' && <POS {...p} />}
              {mod === 'sales' && <Sales {...p} />}
              {mod === 'stock' && <Stock {...p} />}
              {mod === 'money' && <Money {...p} />}
              {mod === 'deni' && <Deni {...p} />}
              {mod === 'purchases' && <Purchases {...p} />}
              {mod === 'analytics' && <Analytics {...p} />}
              {mod === 'controls' && <OwnerControls {...p} />}
              {mod === 'accounting' && (
                <>
                  {!entitlements?.features.reports && (
                    <div className="notice">
                      <p>
                        Your existing accounts remain viewable. Upgrade to Duka for report exports and advanced
                        reporting features.
                      </p>
                      <Action onClick={() => go('billing')}>View plans</Action>
                    </div>
                  )}
                  <Accounting
                    {...p}
                    authorizeExport={async (all = false) => {
                      const r = await tenantRequest('authorize-export', business.id, { all })
                      if (!r.ok) throw Error('Upgrade your plan for this export.')
                    }}
                  />
                  {!readOnly && <YearEnd {...p} />}
                </>
              )}
              {mod === 'contacts' && <Contacts {...p} />}
              {mod === 'employees' && <Employees {...p} />}
              {mod === 'payroll' && <Payroll {...p} />}
              {mod === 'manufacturing' && <Manufacturing {...p} />}
              {mod === 'notes' && <Notes {...p} />}
              {mod === 'settings' && (
                <>
                  <BusinessTools business={business} onChanged={listBusinesses} />
                  <Settings key={p.book.shop} {...p} />
                </>
              )}
              {mod === 'account' && <Account user={user} {...p} />}
            </>
          )}
        </main>
      </div>
      <nav className="bottom-nav">
        {(
          [
            ['home', 'Home', House],
            ['pos', 'Sell', ShoppingBag],
            ['stock', 'Stock', Package],
            ['more', 'More', Ellipsis],
          ] as const
        ).map(([id, t, Icon]) => (
          <button
            key={id}
            className={(id === 'more' ? menu : mod === id && !menu) ? 'active' : ''}
            onClick={() => (id === 'more' ? Menu(!menu) : go(id))}
          >
            <Icon size={22} aria-hidden />
            {t}
          </button>
        ))}
      </nav>
    </div>
  )
}

// Finds products, contacts and documents across the books and opens the right screen.
function GlobalSearch({ p }: { p: ModuleProps }) {
  const [q, Q] = useState('')
  const [open, Open] = useState(false)
  const term = q.trim().toLowerCase()
  const hits = !term
    ? []
    : [
        ...p.book.items
          .filter((i) => (i.name + ' ' + (i.code || '')).toLowerCase().includes(term))
          .slice(0, 5)
          .map((i) => ({ id: i.id, kind: 'Product', text: i.name, go: 'pos' })),
        ...p.book.contacts
          .filter((c) => c.name.toLowerCase().includes(term))
          .slice(0, 5)
          .map((c) => ({ id: c.id, kind: c.role === 'supplier' ? 'Supplier' : 'Customer', text: c.name, go: 'contacts' })),
        ...p.book.tx
          .filter((t) => !t.void && ((t.no || '') + ' ' + (t.customer || '')).toLowerCase().includes(term))
          .slice(-5)
          .reverse()
          .map((t) => ({
            id: t.id,
            kind: t.no,
            text: `${t.customer || t.supplier || t.memo || t.type} · ${fmt(num(p.R.der[t.id]?.total ?? t.amount))}`,
            go: t.type === 'sale' || t.type === 'creditnote' ? 'sales' : 'money',
          })),
      ]
  return (
    <div className="global-search">
      <Search size={20} aria-hidden />
      <input
        type="search"
        placeholder="Search sales, products, contacts…"
        aria-label="Search"
        value={q}
        onChange={(e) => {
          Q(e.target.value)
          Open(true)
        }}
        onFocus={() => Open(true)}
        onBlur={() => setTimeout(() => Open(false), 150)}
      />
      {open && term && (
        <div className="popover search-results" role="listbox">
          {hits.map((h) => (
            <button
              key={h.kind + h.id}
              role="option"
              aria-selected={false}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                Q('')
                Open(false)
                p.go(h.go)
              }}
            >
              <span className="muted">{h.kind}</span> {h.text}
            </button>
          ))}
          {!hits.length && <p className="muted">No matches.</p>}
        </div>
      )}
    </div>
  )
}

function Auth() {
  const c = getSupabaseBrowserClient()
  const [mode, M] = useState('login'),
    [email, E] = useState(''),
    [password, P] = useState(''),
    [busy, B] = useState(false),
    [msg, Msg] = useState(''),
    [error, Err] = useState('')
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    B(true)
    Err('')
    Msg('')
    try {
      const redirect = location.origin + '/auth/callback'
      if (mode === 'signup') {
        const r = await c.auth.signUp({ email, password, options: { emailRedirectTo: redirect } })
        if (r.error) throw r.error
        Msg(
          r.data.session
            ? 'Account created. Opening your blank books…'
            : 'Check your email to confirm your account, then sign in. Your books start blank.',
        )
      } else if (mode === 'reset') {
        const r = await c.auth.resetPasswordForEmail(email, { redirectTo: redirect })
        if (r.error) throw r.error
        Msg('If an account exists, a password recovery email has been requested.')
      } else {
        const r = await c.auth.signInWithPassword({ email, password })
        if (r.error) throw r.error
      }
    } catch (e) {
      Err(authMessage(e))
    } finally {
      B(false)
    }
  }
  return (
    <div className="auth-page">
      <section className="auth-story">
        <a className="brand" href="/">
          <BookOpen size={34} strokeWidth={2.2} aria-hidden />
          Duka Books
        </a>
        <p className="eyebrow">LESS GUESSWORK. MORE CLARITY.</p>
        <h1>
          Your business.
          <br />
          All accounted for.
        </h1>
        <p>
          From the first sale to the month-end numbers. Keep your stock, money and daily operations together
          in one private workspace.
        </p>
        <div className="story-ledger">
          <span>SELL WITH CONFIDENCE</span>
          <strong>Every sale has a story.</strong>
          <div>
            <span>Sales & invoices</span>
            <b>↗</b>
          </div>
          <div>
            <span>Stock & purchasing</span>
            <b>▦</b>
          </div>
          <div>
            <span>Accounts & reports</span>
            <b>≡</b>
          </div>
        </div>
        <small>KSh bookkeeping · Private books · Clear decisions</small>
      </section>
      <section className="auth-form-wrap">
        <form className="auth-form" onSubmit={submit}>
          <div className="flex justify-end">
            <LangSwitch />
          </div>
          <p className="eyebrow">WELCOME TO DUKA BOOKS</p>
          <h2>
            {mode === 'signup'
              ? 'A fresh start for your books'
              : mode === 'reset'
                ? 'Let’s get you back in'
                : 'Welcome back.'}
          </h2>
          <p className="muted">
            {mode === 'signup'
              ? 'Create your account. Your business records stay private.'
              : mode === 'reset'
                ? 'Enter your account email for a recovery link.'
                : 'Sign in to pick up where you left off.'}
          </p>
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          {msg && (
            <p className="notice" role="status">
              {msg}
            </p>
          )}
          <Input
            label="Email address"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e: any) => E(e.target.value)}
          />
          {mode !== 'reset' && (
            <Input
              label="Password"
              type="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              required
              minLength={mode === 'signup' ? 8 : undefined}
              value={password}
              onChange={(e: any) => P(e.target.value)}
            />
          )}
          <button className="primary" disabled={busy}>
            {busy
              ? 'Please wait…'
              : mode === 'signup'
                ? 'Create account →'
                : mode === 'reset'
                  ? 'Send recovery link'
                  : 'Sign in →'}
          </button>
          <div className="auth-options">
            <button
              type="button"
              onClick={() => {
                M(mode === 'signup' ? 'login' : 'signup')
                Err('')
                Msg('')
              }}
            >
              {mode === 'signup' ? 'Already have an account? Sign in' : 'New here? Create account'}
            </button>
            <button
              type="button"
              onClick={() => {
                M(mode === 'reset' ? 'login' : 'reset')
                Err('')
                Msg('')
              }}
            >
              {mode === 'reset' ? 'Back to sign in' : 'Forgot password?'}
            </button>
          </div>
          <p className="auth-fine">
            Your own books, not a shared sample. Email confirmation is required before your first sign in.
          </p>
        </form>
      </section>
    </div>
  )
}
function PasswordRecovery({ done }: { done: () => void }) {
  const [password, P] = useState(''),
    [error, E] = useState(''),
    [busy, B] = useState(false)
  return (
    <form
      className="card p-8 space-y-5"
      onSubmit={async (e) => {
        e.preventDefault()
        B(true)
        const r = await getSupabaseBrowserClient().auth.updateUser({ password })
        B(false)
        if (r.error) E(r.error.message)
        else done()
      }}
    >
      <h1>Choose a new password</h1>
      <Input
        label="New password"
        type="password"
        minLength={8}
        required
        value={password}
        onChange={(e: any) => P(e.target.value)}
      />
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="primary">
        Update password
      </button>
    </form>
  )
}
function Account(p: ModuleProps & { user: User }) {
  const [password, P] = useState(''),
    [confirmation, C] = useState(''),
    [error, E] = useState(''),
    [busy, B] = useState(false)
  const c = getSupabaseBrowserClient()
  return (
    <div className="space-y-6">
      <Panel title="Your private account">
        <p>{p.user.email}</p>
        <p className="muted">
          Access to this business is controlled by its owner and staff memberships. Manage staff in Business
          settings.
        </p>
        <Action
          onClick={async () => {
            const r = await c.auth.signOut()
            if (r.error) E(r.error.message)
          }}
        >
          Sign out
        </Action>
      </Panel>
      <TwoStepSettings />
      <Panel title="Permanently delete account">
        <p>
          Deleting your account removes your login and every business you own where you are the only member, with all
          their records. It cannot be undone. If others work in your business, remove them first; a renewing card plan
          must be stopped in Billing first. Download a backup before you continue.
        </p>
        <Action onClick={() => exportBackup(p.book)}>Download backup first</Action>
        <Input
          label="Confirm your current password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e: any) => P(e.target.value)}
        />
        <Input label="Type DELETE to confirm" value={confirmation} onChange={(e: any) => C(e.target.value)} />
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        <Action
          disabled={busy || p.busy || confirmation !== 'DELETE' || !password}
          onClick={async () => {
            if (!confirm('Permanently delete your account and all of your books?')) return
            B(true)
            E('')
            try {
              const { data } = await c.auth.getSession()
              if (!data.session) throw Error('Sign in again to continue.')
              const res = await fetch('/api/account/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
                body: JSON.stringify({ confirmation, password }),
              })
              const r = await res.json().catch(() => ({}))
              if (!res.ok || !r.deleted) throw Error(r.error || 'Account deletion could not be completed. Your session has been kept.')
              await clearCache()
              await c.auth.signOut({ scope: 'local' })
              location.assign('/')
            } catch (e) {
              E(e instanceof Error ? e.message : 'Could not delete account.')
            } finally {
              B(false)
            }
          }}
        >
          Permanently delete my account
        </Action>
        <Action
          onClick={() => {
            P('')
            C('')
            E('')
          }}
        >
          Cancel
        </Action>
      </Panel>
    </div>
  )
}
