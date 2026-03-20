/**
 * SellerReply AI — Express Backend
 * Handles: Claude API proxy, Razorpay payments, rate limiting
 */

require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const helmet     = require('helmet');
const rateLimit  = require('express-rate-limit');
const Anthropic  = require('@anthropic-ai/sdk');
const Razorpay   = require('razorpay');
const { v4: uuidv4 } = require('uuid');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Clients ───────────────────────────────────────────────────
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const razorpay = new Razorpay({
  key_id:     process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// ── Plan config ───────────────────────────────────────────────
const PLANS = {
  pro: {
    name:       'SellerReply Pro',
    amount:     49900,    // ₹499 in paise
    daily_limit: 500,
  },
  business: {
    name:       'SellerReply Business',
    amount:     129900,   // ₹1,299 in paise
    daily_limit: null,    // unlimited
  },
};

// ── Middleware ─────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false, // relax for API server
}));

app.use(cors({
  origin: [
    process.env.FRONTEND_URL || 'http://localhost:5500',
    /\.replit\.app$/,           // allow any replit.app subdomain
    /\.vercel\.app$/,
    /\.netlify\.app$/,
  ],
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type', 'x-plan-token'],
}));

app.use(express.json({ limit: '20kb' }));

// ── Global rate limiter ────────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max:      parseInt(process.env.RATE_LIMIT_MAX, 10) || 60,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: 'Too many requests. Please slow down.' },
});
app.use(globalLimiter);

// ── Strict limiter for AI endpoint ────────────────────────────
const aiLimiter = rateLimit({
  windowMs: 60 * 1000,   // 1 minute window
  max:      20,          // 20 AI calls per minute per IP
  message:  { error: 'AI rate limit reached. Try again in a minute.' },
});

// ── Helpers ───────────────────────────────────────────────────
function buildSystemPrompt(platform, tone, context) {
  return `You are an expert customer support agent for an online seller on ${platform}.
Your tone must be ${tone}.
Write a professional, helpful customer support reply.
${context ? `Additional seller context: ${context}` : ''}
Guidelines:
- Keep replies concise (3–5 sentences for simple issues; more if complexity demands).
- Use a warm greeting and a professional sign-off (e.g. "Best regards, [Store Name] Support Team").
- Do NOT invent tracking numbers, dates, or promises you cannot fulfil.
- Do NOT include meta-commentary or explain what you are doing — output only the reply text.
- Mirror platform norms: Amazon replies are formal; Etsy replies are warm/handcrafted; TikTok Shop replies are friendly/casual; Flipkart replies are helpful and direct.`;
}

function validateReplyInput({ customerMessage, platform, tone }) {
  if (!customerMessage || typeof customerMessage !== 'string')
    return 'customerMessage is required.';
  if (customerMessage.trim().length < 5)
    return 'customerMessage is too short.';
  if (customerMessage.length > 2000)
    return 'customerMessage must be under 2000 characters.';

  const validPlatforms = ['General','Shopify','Amazon','Etsy','TikTok Shop','eBay','Flipkart'];
  if (platform && !validPlatforms.includes(platform))
    return `Invalid platform. Choose from: ${validPlatforms.join(', ')}`;

  const validTones = ['Friendly','Professional','Empathetic','Assertive','Apologetic','Concise'];
  if (tone && !validTones.includes(tone))
    return `Invalid tone. Choose from: ${validTones.join(', ')}`;

  return null;
}

// ═══════════════════════════════════════════════════════════════
//  ROUTES
// ═══════════════════════════════════════════════════════════════

// Health check
app.get('/health', (_req, res) => {
  res.json({
    status:    'ok',
    service:   'SellerReply AI API',
    version:   '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// ── POST /api/generate ─────────────────────────────────────────
// Generate a single AI customer reply
app.post('/api/generate', aiLimiter, async (req, res) => {
  const {
    customerMessage,
    platform = 'General',
    tone     = 'Friendly',
    context  = '',
  } = req.body;

  // Validate
  const validationError = validateReplyInput({ customerMessage, platform, tone });
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }

  try {
    const message = await anthropic.messages.create({
      model:      'claude-sonnet-4-20250514',
      max_tokens: 1024,
      system:     buildSystemPrompt(platform, tone, context),
      messages:   [{ role: 'user', content: customerMessage.trim() }],
    });

    const reply = message.content?.[0]?.text || '';
    if (!reply) throw new Error('Empty response from AI.');

    return res.json({
      success: true,
      reply,
      usage: {
        input_tokens:  message.usage?.input_tokens,
        output_tokens: message.usage?.output_tokens,
      },
    });
  } catch (err) {
    console.error('[/api/generate]', err.message);

    // Anthropic-specific errors
    if (err.status === 401) return res.status(500).json({ error: 'Invalid Anthropic API key.' });
    if (err.status === 429) return res.status(429).json({ error: 'AI quota exceeded. Try again shortly.' });

    return res.status(500).json({ error: 'Failed to generate reply. Please try again.' });
  }
});

// ── POST /api/generate-bulk ────────────────────────────────────
// Generate replies for multiple messages (max 20 per call)
app.post('/api/generate-bulk', aiLimiter, async (req, res) => {
  const {
    messages = [],
    platform = 'General',
    tone     = 'Friendly',
  } = req.body;

  if (!Array.isArray(messages) || messages.length === 0)
    return res.status(400).json({ error: 'messages must be a non-empty array.' });

  if (messages.length > 20)
    return res.status(400).json({ error: 'Max 20 messages per bulk request.' });

  const system = buildSystemPrompt(platform, tone, '');
  const results = [];

  for (const [i, msg] of messages.entries()) {
    if (!msg || typeof msg !== 'string' || msg.trim().length < 3) {
      results.push({ index: i, success: false, error: 'Message too short or empty.' });
      continue;
    }
    try {
      const message = await anthropic.messages.create({
        model:      'claude-sonnet-4-20250514',
        max_tokens: 512,
        system,
        messages:   [{ role: 'user', content: msg.trim() }],
      });
      results.push({
        index:   i,
        success: true,
        reply:   message.content?.[0]?.text || '',
      });
    } catch (err) {
      results.push({ index: i, success: false, error: err.message });
    }
  }

  return res.json({ success: true, results });
});

// ── POST /api/payment/create-order ────────────────────────────
// Create a Razorpay order before showing checkout
app.post('/api/payment/create-order', async (req, res) => {
  const { plan } = req.body;

  if (!PLANS[plan])
    return res.status(400).json({ error: `Invalid plan. Choose 'pro' or 'business'.` });

  const planConfig = PLANS[plan];

  try {
    const order = await razorpay.orders.create({
      amount:   planConfig.amount,
      currency: 'INR',
      receipt:  `receipt_${uuidv4().slice(0, 8)}`,
      notes: {
        plan,
        product: 'SellerReply AI',
      },
    });

    return res.json({
      success:  true,
      orderId:  order.id,
      amount:   order.amount,
      currency: order.currency,
      plan,
      planName: planConfig.name,
      keyId:    process.env.RAZORPAY_KEY_ID,
    });
  } catch (err) {
    console.error('[/api/payment/create-order]', err.message);
    return res.status(500).json({ error: 'Could not create payment order.' });
  }
});

// ── POST /api/payment/verify ───────────────────────────────────
// Verify Razorpay payment signature after checkout
app.post('/api/payment/verify', async (req, res) => {
  const {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    plan,
  } = req.body;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature)
    return res.status(400).json({ error: 'Missing payment verification fields.' });

  const crypto = require('crypto');
  const expectedSignature = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  if (expectedSignature !== razorpay_signature) {
    console.warn('[payment/verify] Signature mismatch!', { razorpay_order_id });
    return res.status(400).json({ error: 'Payment verification failed. Invalid signature.' });
  }

  // ✅ Payment verified
  // In production: save subscription to DB, send confirmation email, etc.
  const planConfig = PLANS[plan] || PLANS.pro;

  console.log(`[payment/verify] ✅ Payment verified — Plan: ${plan}, PaymentID: ${razorpay_payment_id}`);

  return res.json({
    success:     true,
    plan,
    planName:    planConfig.name,
    daily_limit: planConfig.daily_limit,
    paymentId:   razorpay_payment_id,
    message:     `Upgrade to ${planConfig.name} successful!`,
  });
});

// ── 404 handler ───────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// ── Global error handler ──────────────────────────────────────
app.use((err, _req, res, _next) => {
  console.error('[Unhandled]', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// ── Start ─────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════╗
║       SellerReply AI — Backend           ║
║  🚀  Running on http://localhost:${PORT}    ║
║  🌍  Env: ${(process.env.NODE_ENV || 'development').padEnd(30)}║
╚══════════════════════════════════════════╝
  `);
});

module.exports = app;
