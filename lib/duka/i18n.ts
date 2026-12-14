'use client'
import { SW, SW_PATTERNS } from './sw'
import { SHENG, SHENG_PATTERNS } from './sheng'

/* Translates what the app renders, in place, from one dictionary per language.
   React keeps rendering English; text nodes and a few attributes are rewritten
   after each render and restored when switching back to English. Only nodeValue
   and attributes change, never the DOM structure, so React stays in control. */
export type Lang = 'en' | 'sw' | 'sheng'
export const LANGS: [Lang, string, string][] = [
  ['en', 'EN', 'English'],
  ['sw', 'SW', 'Kiswahili'],
  ['sheng', 'SHENG', 'Sheng'],
]
const KEY = 'duka-lang'
const ATTRS = ['placeholder', 'aria-label', 'title']
let lang: Lang = 'en'

function lookup(text: string): string | null {
  if (lang === 'en') return null
  const dicts = lang === 'sheng' ? [SHENG, SW] : [SW]
  const pats = lang === 'sheng' ? [...SHENG_PATTERNS, ...SW_PATTERNS] : SW_PATTERNS
  for (const d of dicts) if (Object.prototype.hasOwnProperty.call(d, text)) return d[text]
  for (const [re, out] of pats) if (re.test(text)) return text.replace(re, out)
  return null
}
/** For strings shown outside the page, such as confirm boxes. */
export function tr(text: string) {
  return lookup(text.trim()) ?? text
}

type Seen = { orig: string; out: string }
const textSeen = new WeakMap<Node, Seen>()
const attrSeen = new WeakMap<Element, Record<string, Seen>>()
const skip = (el: Element | null) => !!el?.closest('script,style,textarea,[contenteditable],[data-no-translate]')
// Inputs keep what the user typed, but their placeholder and label are interface text.
const skipAttrs = (el: Element) => !!el.closest('[data-no-translate]')

function doText(n: Text) {
  const v = n.nodeValue || ''
  const seen = textSeen.get(n)
  if (seen && v === seen.out) return
  const orig = v
  const core = orig.trim()
  if (!core || !/[A-Za-z]/.test(core)) return
  const t = lookup(core)
  if (t == null) {
    textSeen.delete(n)
    return
  }
  const out = orig.replace(core, t)
  textSeen.set(n, { orig, out })
  if (out !== v) n.nodeValue = out
}
function doAttrs(el: Element) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (v == null) continue
    const rec = attrSeen.get(el) || {}
    if (rec[a] && rec[a].out === v) continue
    const t = lookup(v.trim())
    if (t == null) continue
    rec[a] = { orig: v, out: t }
    attrSeen.set(el, rec)
    el.setAttribute(a, t)
  }
}
function walk(root: Node) {
  if (root.nodeType === 3) {
    if (!skip(root.parentElement)) doText(root as Text)
    return
  }
  if (root.nodeType !== 1 || skip(root as Element)) return
  if (!skipAttrs(root as Element)) doAttrs(root as Element)
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let n: Node | null = w.nextNode()
  while (n) {
    if (n.nodeType === 1) {
      if (!skipAttrs(n as Element)) doAttrs(n as Element)
    } else if (!skip(n.parentElement)) doText(n as Text)
    n = w.nextNode()
  }
}
function restore(root: Node) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let n: Node | null = w.currentNode
  while (n) {
    if (n.nodeType === 3) {
      const s = textSeen.get(n)
      if (s && n.nodeValue === s.out) n.nodeValue = s.orig
      textSeen.delete(n)
    } else {
      const rec = attrSeen.get(n as Element)
      if (rec)
        for (const [a, s] of Object.entries(rec)) if ((n as Element).getAttribute(a) === s.out) (n as Element).setAttribute(a, s.orig)
      attrSeen.delete(n as Element)
    }
    n = w.nextNode()
  }
}

let observer: MutationObserver | null = null
let nativeConfirm: typeof window.confirm | null = null
let nativePrompt: typeof window.prompt | null = null
let nativeAlert: typeof window.alert | null = null

export function getLang(): Lang {
  return lang
}
export function savedLang(): Lang {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'sw' || v === 'sheng' ? v : 'en'
  } catch {
    return 'en'
  }
}
export function applyLang(next: Lang) {
  if (typeof document === 'undefined') return
  try {
    localStorage.setItem(KEY, next)
  } catch {}
  lang = next
  document.documentElement.lang = next === 'en' ? 'en' : 'sw'
  observer?.disconnect()
  observer = null
  restore(document.body)
  if (next === 'en') {
    if (nativeConfirm) window.confirm = nativeConfirm
    if (nativePrompt) window.prompt = nativePrompt
    if (nativeAlert) window.alert = nativeAlert
    return
  }
  nativeConfirm ??= window.confirm.bind(window)
  nativePrompt ??= window.prompt.bind(window)
  nativeAlert ??= window.alert.bind(window)
  window.confirm = (m?: string) => nativeConfirm!(m == null ? m : tr(m))
  window.prompt = (m?: string, d?: string) => nativePrompt!(m == null ? m : tr(m), d)
  window.alert = (m?: any) => nativeAlert!(typeof m === 'string' ? tr(m) : m)
  walk(document.body)
  observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') walk(m.target)
      else if (m.type === 'attributes') {
        if (m.target.nodeType === 1 && !skipAttrs(m.target as Element)) doAttrs(m.target as Element)
      } else m.addedNodes.forEach(walk)
    }
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  })
}
