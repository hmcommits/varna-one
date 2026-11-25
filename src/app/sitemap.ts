import { MetadataRoute } from 'next'
import { getSiteUrl, getStoreDataForServer } from '@/lib/serverStore'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = getSiteUrl()
  const store = await getStoreDataForServer()
  const categories = (store.categories || []).filter((c) => c.visible !== false)
  const activeCategorySet = new Set(categories.map((c) => c.title.trim().toLowerCase()))
  const products = (store.products || []).filter((p) => {
    if (activeCategorySet.size === 0) return true
    const pCat = (p.category || '').trim().toLowerCase()
    return (
      activeCategorySet.has(pCat) ||
      Array.from(activeCategorySet).some((act) => pCat === act || pCat.includes(act) || act.includes(pCat))
    )
  })

  const now = new Date()

  // 1. Core primary landing pages
  const staticRoutes: MetadataRoute.Sitemap = [
    {
      url: siteUrl,
      lastModified: now,
      changeFrequency: 'daily',
      priority: 1.0,
    },
    {
      url: `${siteUrl}/products`,
      lastModified: now,
      changeFrequency: 'daily',
      priority: 0.9,
    },
  ]

  // 2. Category routes
  const categoryRoutes: MetadataRoute.Sitemap = categories.map((c) => ({
    url: `${siteUrl}/products?category=${encodeURIComponent(c.title)}`,
    lastModified: now,
    changeFrequency: 'weekly',
    priority: 0.85,
  }))

  // 3. Dynamic Individual Product Details Pages
  const productRoutes: MetadataRoute.Sitemap = products.map((p) => ({
    url: `${siteUrl}/products/${p.id}`,
    lastModified: store.lastUpdated ? new Date(store.lastUpdated) : now,
    changeFrequency: 'weekly',
    priority: 0.8,
  }))

  return [...staticRoutes, ...categoryRoutes, ...productRoutes]
}
