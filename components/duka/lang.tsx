'use client'

import { useEffect, useState } from 'react'
import { applyLang, getLang, LANGS, savedLang, type Lang } from '@/lib/duka/i18n'

let started = false
const listeners = new Set<(l: Lang) => void>()

/** EN → SW → SHENG switch. Every copy on the page stays in step. */
export function LangSwitch({ className = 'lang-pill' }: { className?: string }) {
  const [lang, setLang] = useState<Lang>('en')
  useEffect(() => {
    listeners.add(setLang)
    if (!started) {
      started = true
      const l = savedLang()
      if (l !== 'en') applyLang(l)
    }
    setLang(getLang())
    return () => {
      listeners.delete(setLang)
    }
  }, [])
  const i = LANGS.findIndex((x) => x[0] === lang)
  const next = LANGS[(i + 1) % LANGS.length]
  return (
    <button
      type="button"
      className={className}
      data-no-translate
      title={`${LANGS[i][2]} · switch to ${next[2]}`}
      aria-label={`Language: ${LANGS[i][2]}. Switch to ${next[2]}`}
      onClick={() => {
        applyLang(next[0])
        listeners.forEach((f) => f(next[0]))
      }}
    >
      {LANGS[i][1]}
    </button>
  )
}
