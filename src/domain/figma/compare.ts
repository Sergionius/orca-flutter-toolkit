/** Raw RGBA pixels only. Encoded PNG/JPEG bytes must be decoded by an adapter first. */
type FigmaImage = { bytes: Uint8Array; width: number; height: number; format?: 'rgba' | 'png' | 'jpg' }
type FigmaCompareMetrics = { width: number; height: number; differingPixels: number; totalPixels: number; differenceRatio: number }

export function compareImages(left: FigmaImage, right: FigmaImage): FigmaCompareMetrics {
  if ((left.format && left.format !== 'rgba') || (right.format && right.format !== 'rgba')) {
    throw new Error('compareImages requires decoded RGBA pixels; decode encoded Figma images in an adapter first.')
  }
  if (![left, right].every((image) => Number.isInteger(image.width) && Number.isInteger(image.height) && image.width >= 0 && image.height >= 0 && image.bytes.length >= image.width * image.height * 4)) {
    throw new Error('Invalid RGBA image dimensions or pixel data.')
  }
  const width = Math.max(left.width, right.width)
  const height = Math.max(left.height, right.height)
  const pixels = width * height
  let differingPixels = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const li = (y * left.width + x) * 4
    const ri = (y * right.width + x) * 4
    for (let channel = 0; channel < 4; channel++) {
      if ((left.width <= x || left.height <= y ? 0 : left.bytes[li + channel] ?? 0) !== (right.width <= x || right.height <= y ? 0 : right.bytes[ri + channel] ?? 0)) { differingPixels++; break }
    }
  }
  return { width, height, differingPixels, totalPixels: pixels, differenceRatio: pixels ? differingPixels / pixels : 0 }
}
