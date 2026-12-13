'use client'
import { getSupabaseBrowserClient } from '@/lib/supabase/client'
import { parseBackup } from './engine'
import { tenantRequest } from './tenant-client'
import { Book } from './types'
export type SavedBook = { book: Book; revision: number }
function decode(row: any): SavedBook {
  const book = parseBackup(JSON.stringify(row.document))
  if (!book) throw Error('The saved books could not be validated. Restore a valid backup or contact support.')
  return { book, revision: Number(row.revision) }
}
export async function loadBook(business: string): Promise<SavedBook> {
  return decode(await tenantRequest('book', business))
}
export async function saveBook(business: string, book: Book, revision: number): Promise<SavedBook> {
  if (!parseBackup(JSON.stringify(book))) throw Error('These books failed validation. Nothing was saved.')
  return decode(await tenantRequest('save', business, { book, revision }))
}
