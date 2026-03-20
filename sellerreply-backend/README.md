# SellerReply AI — Backend

Secure Node.js/Express backend for the SellerReply AI ecommerce customer reply tool.

## Project Structure

```
sellerreply-backend/
├── server.js            ← Main Express app (all routes)
├── package.json
├── .env.example         ← Copy to .env and fill in your keys
├── .gitignore
└── public/
    └── index.html       ← Frontend (served statically or hosted separately)
```

## API Endpoints

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/health` | Health check |
| POST | `/api/generate` | Generate a single AI reply |
| POST | `/api/generate-bulk` | Generate replies for multiple messages |
| POST | `/api/payment/create-order` | Create a Razorpay order |
| POST | `/api/payment/verify` | Verify payment signature |

---

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Set up environment variables
```bash
cp .env.example .env
```
Edit `.env` and fill in:
- `ANTHROPIC_API_KEY` — from https://console.anthropic.com
- `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` — from https://dashboard.razorpay.com/app/keys
- `FRONTEND_URL` — your frontend's URL (for CORS)

### 3. Run locally
```bash
# Development (with auto-restart)
npm run dev

# Production
npm start
```

Server starts at **http://localhost:3000**

---

## Deploying on Replit

1. Create a new **Node.js** Repl
2. Upload all files
3. In Replit **Secrets** (🔒 icon), add:
   - `ANTHROPIC_API_KEY`
   - `RAZORPAY_KEY_ID`
   - `RAZORPAY_KEY_SECRET`
   - `FRONTEND_URL` = your frontend Replit URL
   - `NODE_ENV` = `production`
4. Set the **Run** command to: `node server.js`
5. Hit **Run** ✅

Your backend URL will be: `https://your-repl-name.replit.app`

---

## Connecting Frontend to Backend

In `public/index.html`, update line:
```js
const API_BASE = 'http://localhost:3000';
```
to your deployed backend URL:
```js
const API_BASE = 'https://your-backend.replit.app';
```

---

## `/api/generate` — Request & Response

**Request:**
```json
{
  "customerMessage": "Where is my order? It's been 2 weeks.",
  "platform": "Shopify",
  "tone": "Friendly",
  "context": "Order #12345, delayed due to weather"
}
```

**Response:**
```json
{
  "success": true,
  "reply": "Hi there! Thank you for reaching out...",
  "usage": { "input_tokens": 120, "output_tokens": 95 }
}
```

---

## `/api/generate-bulk` — Request & Response

**Request:**
```json
{
  "messages": [
    "Where is my order?",
    "I want a refund.",
    "Wrong item received."
  ],
  "platform": "Amazon",
  "tone": "Professional"
}
```

**Response:**
```json
{
  "success": true,
  "results": [
    { "index": 0, "success": true, "reply": "Dear Customer..." },
    { "index": 1, "success": true, "reply": "We sincerely apologize..." },
    { "index": 2, "success": true, "reply": "Thank you for bringing this..." }
  ]
}
```

---

## Razorpay Payment Flow

```
Frontend                    Backend                   Razorpay
   |                           |                          |
   |-- POST /payment/create-order -->                     |
   |                           |-- Create order --------> |
   |                           | <-- orderId ------------ |
   | <-- { orderId, keyId } -- |                          |
   |                           |                          |
   |-- Open Razorpay Checkout (orderId) ----------------> |
   |                           |    User pays             |
   | <-- payment response ----------------------------- < |
   |                           |                          |
   |-- POST /payment/verify -->|                          |
   |     (with signature)      |-- Verify HMAC            |
   |                           |-- ✅ Grant access         |
   | <-- { plan, success } --- |                          |
```

---

## Rate Limits

| Scope | Limit |
|-------|-------|
| Global (all routes) | 60 req / 15 min per IP |
| `/api/generate` & `/api/generate-bulk` | 20 req / 1 min per IP |

---

## Security Features

- ✅ Helmet.js (HTTP security headers)
- ✅ CORS whitelist (only your frontend domain)
- ✅ Rate limiting (express-rate-limit)
- ✅ Razorpay HMAC signature verification
- ✅ Input validation on all endpoints
- ✅ API keys never exposed to frontend
