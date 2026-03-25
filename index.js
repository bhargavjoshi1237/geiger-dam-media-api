const crypto = require('crypto')
const { Readable } = require('stream')
const express = require('express')
const { buildSrc, upload } = require('@imagekit/javascript')

const app = express()
app.set('trust proxy', true)

const port = Number(process.env.PORT || 3000)
const MAX_UPLOAD_SIZE = process.env.MAX_UPLOAD_SIZE || '25mb'

const IMAGEKIT_PUBLIC_KEY = process.env.IMAGEKIT_PUBLIC_KEY
const IMAGEKIT_PRIVATE_KEY = process.env.IMAGEKIT_PRIVATE_KEY
const IMAGEKIT_URL_ENDPOINT = process.env.IMAGEKIT_URL_ENDPOINT || 'https://ik.imagekit.io/mtdahcqcx'

const binaryParser = express.raw({
  type: () => true,
  limit: MAX_UPLOAD_SIZE
})

function createAuthParams() {
  const token = crypto.randomBytes(16).toString('hex')
  const expire = Math.floor(Date.now() / 1000) + 60 * 10
  const signature = crypto
    .createHash('sha1')
    .update(`${token}${expire}${IMAGEKIT_PRIVATE_KEY}`)
    .digest('hex')

  return { token, expire, signature }
}

function sanitizeFileName(name) {
  const fallback = `upload-${Date.now()}.bin`
  if (!name || typeof name !== 'string') return fallback

  const cleaned = name
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120)

  return cleaned || fallback
}

function resolveBaseUrl(req) {
  return process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`
}

function encodePath(path) {
  return Buffer.from(path, 'utf8').toString('base64url')
}

function decodePath(encoded) {
  try {
    return Buffer.from(encoded, 'base64url').toString('utf8')
  } catch {
    return null
  }
}

function isUnsafePath(path) {
  return !path || !path.startsWith('/') || path.includes('..')
}

function parsePositiveInt(value) {
  if (!value) return null
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) return null
  return parsed
}

app.get('/', (_req, res) => {
  res.json({
    service: 'imagekit-upload-proxy',
    endpoints: {
      uploadBinary: 'POST /upload',
      maskedDownload: 'GET /download/:encodedPath'
    }
  })
})

app.post('/upload', binaryParser, async (req, res) => {
  if (!IMAGEKIT_PUBLIC_KEY || !IMAGEKIT_PRIVATE_KEY || !IMAGEKIT_URL_ENDPOINT) {
    return res.status(500).json({
      error: 'ImageKit environment is not configured.',
      required: ['IMAGEKIT_PUBLIC_KEY', 'IMAGEKIT_PRIVATE_KEY', 'IMAGEKIT_URL_ENDPOINT']
    })
  }

  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({
      error: 'Request body must contain binary file bytes.'
    })
  }

  const startedAt = Date.now()
  const fileName = sanitizeFileName(req.query.fileName || req.get('x-file-name'))
  const folder = typeof req.query.folder === 'string' ? req.query.folder : undefined

  try {
    const auth = createAuthParams()
    const imagekitResult = await upload({
      file: req.body,
      fileName,
      folder,
      publicKey: IMAGEKIT_PUBLIC_KEY,
      token: auth.token,
      signature: auth.signature,
      expire: auth.expire
    })

    const uploadDurationMs = Date.now() - startedAt
    const filePath = imagekitResult.filePath || new URL(imagekitResult.url).pathname

    if (isUnsafePath(filePath)) {
      return res.status(502).json({
        ok: false,
        error: 'Upload succeeded but returned an invalid file path.'
      })
    }

    const encodedPath = encodePath(filePath)
    const baseUrl = resolveBaseUrl(req)

    const previewUrl = buildSrc({
      urlEndpoint: IMAGEKIT_URL_ENDPOINT,
      src: filePath,
      transformation: [
        {
          width: 400,
          height: 300
        }
      ]
    })

    return res.status(201).json({
      ok: true,
      stats: {
        uploadDurationMs,
        bytesReceived: req.body.length,
        contentType: req.get('content-type') || 'application/octet-stream',
        fileName
      },
      imagekit: imagekitResult,
      links: {
        imagekitUrl: imagekitResult.url,
        previewUrl,
        maskedDownloadUrl: `${baseUrl}/download/${encodedPath}`
      }
    })
  } catch (error) {
    return res.status(502).json({
      ok: false,
      error: 'Failed to upload file to ImageKit.',
      details: error && error.message ? error.message : 'Unknown upload error.'
    })
  }
})

app.get('/download/:encodedPath', async (req, res) => {
  const decodedPath = decodePath(req.params.encodedPath)
  if (isUnsafePath(decodedPath)) {
    return res.status(400).json({
      error: 'Invalid file path token.'
    })
  }

  const width = parsePositiveInt(req.query.width)
  const height = parsePositiveInt(req.query.height)
  const transformation = []

  if (width || height) {
    const t = {}
    if (width) t.width = width
    if (height) t.height = height
    transformation.push(t)
  }

  const proxiedUrl = buildSrc({
    urlEndpoint: IMAGEKIT_URL_ENDPOINT,
    src: decodedPath,
    transformation: transformation.length ? transformation : undefined
  })

  try {
    const upstream = await fetch(proxiedUrl)
    if (!upstream.ok || !upstream.body) {
      return res.status(upstream.status || 502).json({
        error: 'Failed to fetch file from ImageKit.'
      })
    }

    const passthroughHeaders = [
      'content-type',
      'content-length',
      'cache-control',
      'etag',
      'last-modified',
      'content-disposition'
    ]

    passthroughHeaders.forEach((header) => {
      const value = upstream.headers.get(header)
      if (value) {
        res.setHeader(header, value)
      }
    })

    if (req.query.download === '1') {
      const downloadName = sanitizeFileName(req.query.name || decodedPath.split('/').pop())
      res.setHeader('content-disposition', `attachment; filename="${downloadName}"`)
    }

    Readable.fromWeb(upstream.body).pipe(res)
  } catch (error) {
    return res.status(502).json({
      error: 'Proxy request failed.',
      details: error && error.message ? error.message : 'Unknown proxy error.'
    })
  }
})

app.listen(port, () => {
  console.log(`ImageKit proxy server listening on port ${port}`)
})
