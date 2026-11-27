import { StoreState } from '@/types/store'

/**
 * Universal category matching and normalization utility for Varna Store.
 * Provides resilient, typo-tolerant, and variation-proof category comparison.
 */

export function normalizeCategoryKey(val?: string | null): string {
  if (!val) return ''
  let s = val.toLowerCase().trim()
  // Strip non-alphanumeric characters
  s = s.replace(/[^a-z0-9]/g, '')
  // Normalize known apparel phonetic/spelling variations
  s = s.replace(/overseiz/g, 'oversiz')
  s = s.replace(/hoddie/g, 'hoodie')
  s = s.replace(/hoddy/g, 'hoodie')
  s = s.replace(/hoddies/g, 'hoodie')
  s = s.replace(/hoodies/g, 'hoodie')
  s = s.replace(/tshirts?/g, 'tee')
  s = s.replace(/tees?/g, 'tee')
  s = s.replace(/shirts?/g, 'shirt')
  // Strip common plural endings
  if (s.endsWith('ies')) {
    s = s.slice(0, -3) + 'y'
  } else if (s.endsWith('s') && !s.endsWith('ss')) {
    s = s.slice(0, -1)
  }
  return s
}

/**
 * Checks if two category names refer to the same category,
 * handling case, whitespace, typos (overseized/oversized, hoddies/hoodies),
 * singular/plural (tee/tees, shirt/shirts, hoodie/hoodies), and composite phrasing.
 */
export function areCategoriesMatching(cat1?: string | null, cat2?: string | null): boolean {
  if (!cat1 || !cat2) return false
  const c1 = cat1.toLowerCase().trim()
  const c2 = cat2.toLowerCase().trim()
  if (c1 === c2) return true
  if (c1.length > 2 && c2.length > 2 && (c1.includes(c2) || c2.includes(c1))) return true

  const norm1 = normalizeCategoryKey(c1)
  const norm2 = normalizeCategoryKey(c2)
  if (norm1 && norm2) {
    if (norm1 === norm2) return true
    if (norm1.length > 3 && norm2.length > 3 && (norm1.includes(norm2) || norm2.includes(norm1))) {
      return true
    }
  }

  // Token overlap (e.g. "oversized" in both "OVERSIZED TEE" and "OVERSEIZED TEE")
  const tokens1 = c1
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !['and', 'the', 'for'].includes(t))
    .map(normalizeCategoryKey)
  const tokens2 = c2
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !['and', 'the', 'for'].includes(t))
    .map(normalizeCategoryKey)

  if (tokens1.length > 0 && tokens2.length > 0) {
    const hasOverlap = tokens1.some((t1) => tokens2.includes(t1))
    if (hasOverlap) return true
  }

  return false
}

/**
 * Checks if a product belongs to any of the active categories configured in admin.
 */
export function isProductInActiveCategories(
  productCategory?: string | null,
  activeCategoryTitles: string[] = []
): boolean {
  if (!activeCategoryTitles || activeCategoryTitles.length === 0) return true
  if (!productCategory) return false

  return activeCategoryTitles.some((act) => areCategoriesMatching(productCategory, act))
}

/**
 * Automatically reconciles product categories to the exact active category title
 * when a category was edited, renamed, or spelling-corrected (e.g. OVERSEIZED TEE -> OVERSIZED TEE, HODDIES -> HOODIES).
 */
export function reconcileStoreCategories(data: StoreState): StoreState {
  if (!data || !Array.isArray(data.categories) || !Array.isArray(data.products)) {
    return data
  }
  const activeCats = data.categories.filter((c) => c.visible !== false)
  if (activeCats.length === 0) return data

  const updatedProducts = data.products.map((p) => {
    if (!p.category) return p
    const currentCat = p.category.trim()
    const matched = activeCats.find((c) => areCategoriesMatching(c.title, currentCat))
    if (matched && matched.title.trim() !== currentCat) {
      return { ...p, category: matched.title.trim() }
    }
    return p
  })

  return { ...data, products: updatedProducts }
}
