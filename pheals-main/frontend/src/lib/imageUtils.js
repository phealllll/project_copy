function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read that image file. Try a JPG, PNG, or WebP.'))
    }
    img.src = url
  })
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality)
  })
}

export async function compressImageToWebP(
  file,
  { maxWidth = 1280, maxHeight = 1600, quality = 0.82 } = {}
) {
  if (!file || !file.type || !file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).')
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Image is too large (15 MB maximum before optimization).')
  }

  const img = await loadImageElement(file)
  const scale = Math.min(1, maxWidth / img.naturalWidth, maxHeight / img.naturalHeight)
  const width = Math.max(1, Math.round(img.naturalWidth * scale))
  const height = Math.max(1, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, width, height)

  let mimeType = 'image/webp'
  let ext = 'webp'
  let blob = await canvasToBlob(canvas, mimeType, quality)

  if (!blob || blob.type !== 'image/webp') {
    mimeType = 'image/jpeg'
    ext = 'jpg'
    blob = await canvasToBlob(canvas, mimeType, 0.82)
  }

  if (!blob) {
    throw new Error('Could not optimize image. Please try another file.')
  }

  return {
    blob,
    mimeType,
    ext,
    width,
    height,
    sizeKB: Math.max(1, Math.round(blob.size / 1024)),
  }
}