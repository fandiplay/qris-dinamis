# QRIS Dinamis REST API

REST API wrapper around the existing QRIS core. It converts a valid static QRIS payload into a dynamic payload and returns both the QRIS string and a PNG data URL.

## Run locally

Node.js 20+ is recommended.

```bash
npm install
npm run api
```

The API listens on `http://localhost:3001` by default. Set `API_PORT` (or `PORT`) to change the port.

## Endpoints

### Health check

`GET /api/health`

### Generate a dynamic QRIS

`POST /api/qris/dynamic`

Alias: `POST /api/qris/convert`

Headers:

```http
Content-Type: application/json
```

If `API_KEY` is configured on the server, also send `X-API-Key`.

Request:

```json
{
  "qris": "STATIC_QRIS_STRING",
  "amount": 25000,
  "fee": {
    "type": "fixed",
    "value": 1000
  }
}
```

The `fee` property is optional. Supported fee types are `fixed` and `percentage`.

Success response:

```json
{
  "success": true,
  "data": {
    "amount": 25000,
    "fee": { "type": "fixed", "value": 1000 },
    "merchant": {
      "name": "Merchant Name",
      "city": "Jakarta",
      "currency": "360"
    },
    "qrisString": "DYNAMIC_QRIS_STRING",
    "qrImageDataUrl": "data:image/png;base64,...",
    "qrImageBase64": "..."
  },
  "note": "This API only converts the QRIS payload; it does not process or verify payments."
}
```

Example browser request:

```js
const response = await fetch("https://YOUR_API_DOMAIN/api/qris/dynamic", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    qris: "STATIC_QRIS_STRING",
    amount: 25000
  })
});

const result = await response.json();

if (!result.success) throw new Error(result.error);

const qrImage = result.data.qrImageDataUrl;
const qrisString = result.data.qrisString;
```

Display the returned image with:

```html
<img src="data:image/png;base64,..." alt="QRIS dinamis" />
```

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `API_PORT` / `PORT` | `3001` | HTTP listen port |
| `CORS_ORIGIN` | `*` | Comma-separated allowed origins, or `*` |
| `API_KEY` | empty | Optional shared API key |
| `RATE_LIMIT_MAX` | `60` | Requests per IP per minute |

Example:

```env
API_PORT=3001
CORS_ORIGIN=https://kiosku.my.id,https://kandai.my.id
API_KEY=replace-with-a-long-random-secret
RATE_LIMIT_MAX=60
```

When using a browser frontend, do not put a private API key in publicly served JavaScript. Prefer server-to-server calls or leave the key unset and rely on rate limiting plus an origin allowlist. CORS is not an authentication mechanism.

## Deployment notes

Run `npm install` and `npm run api` on a Node.js host. Keep the process alive with a process manager (for example systemd or PM2), and put HTTPS reverse proxying in front of it. Configure the reverse proxy to forward requests to the selected API port.

This service only generates a dynamic QRIS payload and QR image. It does not create a payment transaction with a bank/payment provider, receive payment notifications, or confirm that a customer has paid.
