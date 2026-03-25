# Express + ImageKit Upload Proxy

This service accepts raw binary uploads, stores them on ImageKit, and returns full upload metadata with a masked download URL served through Express.

## Install

```bash
npm install
```

## Required Environment Variables

```bash
export IMAGEKIT_PUBLIC_KEY="your_public_key"
export IMAGEKIT_PRIVATE_KEY="your_private_key"
export IMAGEKIT_URL_ENDPOINT="https://ik.imagekit.io/your_imagekit_id"
```

Optional:

```bash
export PORT=3000
export PUBLIC_BASE_URL="http://localhost:3000"
export MAX_UPLOAD_SIZE="25mb"
```

## Run

```bash
npm start
```

## Binary Upload API

Endpoint:

```text
POST /upload?fileName=my-photo.jpg&folder=/uploads
```

Request body must be raw binary bytes.

Example:

```bash
curl -X POST "http://localhost:3000/upload?fileName=my-photo.jpg&folder=/uploads" \
	-H "Content-Type: image/jpeg" \
	-H "x-file-name: my-photo.jpg" \
	--data-binary "@/absolute/path/to/my-photo.jpg"
```

Response includes:

- upload stats (`bytesReceived`, `contentType`, `uploadDurationMs`)
- full `imagekit` upload response
- `links.maskedDownloadUrl` for proxied access

## Masked Download API

Endpoint:

```text
GET /download/:encodedPath
```

The `encodedPath` comes from upload response `links.maskedDownloadUrl`.

Optional query params:

- `width`: transformed width
- `height`: transformed height
- `download=1`: force browser download
- `name`: file name when `download=1`

Example:

```bash
curl -L "http://localhost:3000/download/<encodedPath>?width=400&height=300" --output result.jpg
```
