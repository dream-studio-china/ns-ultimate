// Storefront banner helpers shared by the store settings form and its tests.

export const STOREFRONT_BANNER_ASPECT_RATIO = 16 / 9
export const STOREFRONT_BANNER_RATIO_TOLERANCE = 0.02

/**
 * True when the image dimensions match the 16:9 banner ratio within tolerance.
 * Non-positive or non-numeric dimensions are rejected.
 */
export function isStorefrontBannerRatio(width, height, tolerance = STOREFRONT_BANNER_RATIO_TOLERANCE) {
  const w = Number(width)
  const h = Number(height)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return false
  if (!Number.isFinite(tolerance) || tolerance < 0) return false
  return Math.abs(w / h - STOREFRONT_BANNER_ASPECT_RATIO) / STOREFRONT_BANNER_ASPECT_RATIO <= tolerance
}

/**
 * Read image pixel dimensions from a browser File/Blob without uploading it.
 */
export function readImageDimensions(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve({ width: image.naturalWidth, height: image.naturalHeight })
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('storefront_banner_image_invalid'))
    }
    image.src = url
  })
}
