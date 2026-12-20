/**
 * Client- and server-safe Cloudinary delivery URL helpers.
 * Never imports Node-only modules (fs/path/sharp) so it works everywhere in React Client Components.
 */

const CLOUDINARY_HOST = 'res.cloudinary.com'
const UPLOAD_MARKER = '/image/upload/'

export const CARD_THUMBNAIL_WIDTH = 600

const CLOUDINARY_TRANSFORM_TOKEN_RE =
  /^(?:w_(?:\d+|auto(?::[a-z0-9_]+)?)|h_(?:\d+|auto)|q_(?:auto(?::(?:best|good|eco|low))?|\d+(?::\d+)?)|f_(?:auto|webp|avif|jpg|jpeg|png|gif)|c_(?:limit|fill|fit|scale|crop|thumb|pad|lfill|mfit|mpad|fill_pad)|g_(?:auto(?::[a-z_]+)?|center|north|south|east|west|north_east|north_west|south_east|south_west|face|faces|custom|xy_center)|dpr_(?:auto|\d+(?:\.\d+)?)|ar_(?:\d+:\d+|\d+(?:\.\d+)?))$/

function isCloudinaryTransformSegment(segment: string): boolean {
  if (!segment) return false
  const parts = segment.split(',').filter(Boolean)
  if (parts.length === 0) return false
  return parts.every((part) => CLOUDINARY_TRANSFORM_TOKEN_RE.test(part))
}

/**
 * Normalizes a Cloudinary image URL to a single fixed-width WebP delivery transform
 * (`c_limit,w_600,q_auto:good`) for grid cards, category cards, and small thumbnails.
 *
 * Non-Cloudinary URLs (`/images/...`, `blob:`, `data:`, Unsplash, `.svg`, or signed
 * `s--...--` URLs) and URLs that already contain sizing (`w_`, `h_`, `c_`) are returned unchanged.
 */
export function getOptimizedCardImageUrl(
  src: string | null | undefined,
  width: number = CARD_THUMBNAIL_WIDTH
): string {
  if (!src || typeof src !== 'string') return ''
  const trimmed = src.trim()
  if (!trimmed) return ''

  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return trimmed
  }

  if (parsed.hostname !== CLOUDINARY_HOST) {
    return trimmed
  }

  const pathname = parsed.pathname
  const markerIndex = pathname.indexOf(UPLOAD_MARKER)
  if (markerIndex === -1 || pathname.toLowerCase().endsWith('.svg')) {
    return trimmed
  }

  const prefix = pathname.slice(0, markerIndex + UPLOAD_MARKER.length)
  const remainder = pathname.slice(markerIndex + UPLOAD_MARKER.length)
  if (!remainder) return trimmed

  const segments = remainder.split('/')
  const firstSegment = segments[0]
  if (!firstSegment || firstSegment.startsWith('s--')) {
    return trimmed
  }

  const safeWidth =
    Number.isFinite(width) && width > 0 ? Math.round(width) : CARD_THUMBNAIL_WIDTH

  let nextRemainder: string
  if (segments.length >= 2 && isCloudinaryTransformSegment(firstSegment)) {
    const tokens = firstSegment.split(',').filter(Boolean)
    const hasSizingOrCrop = tokens.some(
      (t) => t.startsWith('w_') || t.startsWith('h_') || t.startsWith('c_')
    )
    if (hasSizingOrCrop) {
      return trimmed
    }
    nextRemainder = [
      [...tokens, 'c_limit', `w_${safeWidth}`].join(','),
      ...segments.slice(1),
    ].join('/')
  } else {
    nextRemainder = [`c_limit,w_${safeWidth},q_auto:good`, remainder].join('/')
  }

  parsed.pathname = `${prefix}${nextRemainder}`
  return parsed.toString()
}
