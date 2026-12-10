import fs from 'fs'
import path from 'path'
import { getMongoDb } from '@/lib/mongodb'
import { defaultStoreData } from '@/data/defaultStoreData'
import { StoreState, Product } from '@/types/store'
import { reconcileStoreCategories } from '@/lib/categoryUtils'

const LOCAL_STORE_FILE = path.join(process.cwd(), 'src', 'data', 'store.json')

export function getSiteUrl(): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) {
    let url = process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, '')
    if (url === 'https://varnaclothingin.in' || url === 'http://varnaclothingin.in') {
      url = 'https://www.varnaclothingin.in'
    }
    return url
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL.replace(/\/$/, '')}`
  }
  return 'https://www.varnaclothingin.in'
}

function sanitizeServerStore(data: StoreState): StoreState {
  if (!data) return data
  const cleaned = { ...data, enquiries: [] }
  if (cleaned.settings) {
    cleaned.settings = { ...cleaned.settings }
    delete (cleaned.settings as any).passcode
  }
  if (cleaned.categories && Array.isArray(cleaned.categories)) {
    cleaned.categories = cleaned.categories.map((c) => ({
      ...c,
      title: typeof c.title === 'string' ? c.title.trim() : c.title,
    }))
  }
  if (cleaned.products && Array.isArray(cleaned.products)) {
    cleaned.products = cleaned.products.map((p) => ({
      ...p,
      category: typeof p.category === 'string' ? p.category.trim() : p.category,
    }))
  }
  return reconcileStoreCategories(cleaned)
}

function readLocalStore(): StoreState | null {
  try {
    if (fs.existsSync(LOCAL_STORE_FILE)) {
      const data = fs.readFileSync(LOCAL_STORE_FILE, 'utf-8')
      return JSON.parse(data)
    }
  } catch {
    // Fall back to defaultStoreData
  }
  return null
}

export async function getStoreDataForServer(): Promise<StoreState> {
  try {
    const db = await getMongoDb(2000)
    if (db) {
      const config = await db.collection('config').findOne({ _id: 'store_config' as any })
      if (config) {
        return sanitizeServerStore(config as unknown as StoreState)
      }
    }
  } catch {
    // MongoDB unavailable, proceed to local/default fallback
  }

  const local = readLocalStore()
  if (local) return sanitizeServerStore(local)

  return sanitizeServerStore(defaultStoreData)
}

export async function getAllProducts(): Promise<Product[]> {
  const store = await getStoreDataForServer()
  return store.products || []
}

export async function getProductById(id: string): Promise<Product | null> {
  const products = await getAllProducts()
  const found = products.find((p) => p.id === id)
  if (found) return found

  // Also check defaultStoreData in case custom id isn't in store yet
  const fallback = (defaultStoreData.products || []).find((p) => p.id === id)
  return fallback || null
}
