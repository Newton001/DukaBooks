'use client'

import { useEffect, useRef, useState } from 'react'
import { BusinessAccess, tenantRequest } from '@/lib/duka/tenant-client'
import { download, zipFiles } from '@/lib/duka/exports'
import { Action, Input, Panel } from './operations'

type ClosureStatus = { deletion_requested_at: string | null; delete_after: string | null }
const failure = (e: unknown) =>
  e instanceof Error ? e.message : 'This request could not be completed. Please try again.'
function statusOf(value: ClosureStatus): ClosureStatus {
  if (
    !value ||
    !(
      (value.deletion_requested_at === null && value.delete_after === null) ||
      (typeof value.deletion_requested_at === 'string' &&
        typeof value.delete_after === 'string' &&
        Number.isFinite(Date.parse(value.deletion_requested_at)) &&
        Number.isFinite(Date.parse(value.delete_after)))
    )
  )
    throw Error('Closure status could not be confirmed. Refresh and try again.')
  return { deletion_requested_at: value.deletion_requested_at, delete_after: value.delete_after }
}

export function BusinessClosure({ business }: { business: BusinessAccess }) {
  return business.role === 'owner' ? <ClosurePanel key={business.id} business={business} /> : null
}
function ClosurePanel({ business }: { business: BusinessAccess }) {
  const [status, setStatus] = useState<ClosureStatus | null>(null),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [confirmation, setConfirmation] = useState('')
  const lock = useRef(false),
    alive = useRef(true)
  useEffect(() => {
    alive.current = true
    void run('status')
    return () => {
      alive.current = false
    }
  }, [])
  async function run(action: 'status' | 'export' | 'request' | 'cancel') {
    if (lock.current) return
    lock.current = true
    setBusy(action)
    setError('')
    setNotice('')
    try {
      if (action === 'export') {
        const result = await tenantRequest('export-all', business.id)
        if (
          !Array.isArray(result.files) ||
          !result.files.length ||
          !result.files.every(
            (f: unknown) =>
              !!f &&
              typeof f === 'object' &&
              typeof (f as { name?: unknown }).name === 'string' &&
              typeof (f as { data?: unknown }).data === 'string',
          ) ||
          typeof result.filename !== 'string'
        )
          throw Error('The export response was incomplete. Please try again.')
        if (!alive.current) return
        download(new Uint8Array(zipFiles(result.files)).buffer, result.filename, 'application/zip')
        setNotice('Full CSV ZIP download prepared. Store it securely; it contains private financial data.')
      } else {
        const result = statusOf(
          await tenantRequest(
            action === 'status'
              ? 'closure-status'
              : action === 'request'
                ? 'closure-request'
                : 'closure-cancel',
            business.id,
            action === 'request' ? { confirmation } : {},
          ),
        )
        if (!alive.current) return
        setStatus(result)
        if (action === 'request') {
          setConfirmation('')
          setNotice('Business closure requested. You can cancel before the deadline below.')
        }
        if (action === 'cancel')
          setNotice('Deletion cancelled. This business is open again. Your records have been retained.')
      }
    } catch (e) {
      if (alive.current) {
        if (action === 'status') setStatus(null)
        setError(failure(e))
      }
    } finally {
      lock.current = false
      if (alive.current) setBusy('')
    }
  }
  const pending = !!status?.deletion_requested_at,
    expired = !!status?.delete_after && Date.parse(status.delete_after) <= Date.now()
  return (
    <Panel title="Full export & business closure">
      <div className="space-y-4">
        <p>
          These controls apply only to <strong>{business.name}</strong>. Your login and your other businesses
          are not deleted or changed.
        </p>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        <div className="space-y-2">
          <h3 className="font-semibold">Download all business data</h3>
          <p className="muted">
            Download this business’s records as CSV files in a ZIP. This full recovery export is free on every
            plan. Download and keep a copy before requesting closure.
          </p>
          <Action disabled={!!busy || expired} onClick={() => void run('export')}>
            {busy === 'export' ? 'Preparing ZIP…' : 'Download full CSV ZIP'}
          </Action>
        </div>
        <hr />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">Close this business</h3>
          <Action disabled={!!busy} onClick={() => void run('status')}>
            {busy === 'status' ? 'Checking status…' : 'Refresh closure status'}
          </Action>
        </div>
        {!status && (
          <p className="muted" role="status">
            {busy === 'status'
              ? 'Loading closure status…'
              : 'Closure status is unavailable. Refresh to retry before requesting deletion.'}
          </p>
        )}
        {pending ? (
          <div className="space-y-3">
            <p className="notice" role="status">
              {expired ? (
                'The 30-day grace period has ended. This business is awaiting permanent removal; recovery and cancellation are no longer available.'
              ) : (
                <>
                  Closure is pending. This business is read-only during the 30-day grace period. Permanent
                  removal is scheduled after{' '}
                  <strong>
                    {new Date(status!.delete_after!).toLocaleString('en-KE', {
                      timeZone: 'Africa/Nairobi',
                      dateStyle: 'full',
                      timeStyle: 'short',
                    })}{' '}
                    (Nairobi time)
                  </strong>
                  . Export your records or cancel deletion before that deadline.
                </>
              )}
            </p>
            <Action
              disabled={!!busy || expired}
              onClick={() => {
                if (window.confirm(`Cancel deletion of ${business.name} and keep its records?`))
                  void run('cancel')
              }}
            >
              {busy === 'cancel' ? 'Cancelling…' : 'Cancel business deletion'}
            </Action>
          </div>
        ) : (
          status && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault()
                if (confirmation !== business.name || busy) return
                if (
                  window.confirm(
                    `Request closure of ${business.name} only? It becomes read-only immediately. You have 30 days to export or cancel, after which its data will be permanently removed. Your login and other businesses remain intact.`,
                  )
                )
                  void run('request')
              }}
            >
              <p className="muted">
                Requesting deletion makes this business read-only, not immediately erased. You have 30 days to
                export your records or cancel. After that deadline the business and its records will be
                permanently removed.
              </p>
              <Input
                label={`Type the business name exactly to confirm: ${business.name}`}
                required
                autoComplete="off"
                value={confirmation}
                disabled={!!busy}
                onChange={(e: any) => setConfirmation(e.target.value)}
              />
              <Action type="submit" disabled={!!busy || confirmation !== business.name}>
                {busy === 'request' ? 'Requesting closure…' : 'Request business deletion · 30-day grace'}
              </Action>
            </form>
          )
        )}
      </div>
    </Panel>
  )
}
