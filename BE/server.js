// Load environment variables first
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const app = express();
const configuredTrustProxy = process.env.TRUST_PROXY;
if (configuredTrustProxy !== undefined) {
    const numericTrustProxy = Number(configuredTrustProxy);
    app.set(
        'trust proxy',
        Number.isFinite(numericTrustProxy)
            ? numericTrustProxy
            : configuredTrustProxy === 'true'
            ? true
            : configuredTrustProxy === 'false'
            ? false
            : configuredTrustProxy,
    );
} else {
    // Default to 1 (first-hop reverse proxy) for cloud deployments (Render, Vercel, Heroku, AWS)
    app.set('trust proxy', 1);
}

// Import routes
const authRoutes = require('./src/routes/authRoutes');
const documentRoutes = require('./src/routes/documentRoutes');
const aiRoutes = require('./src/routes/aiRoutes');
const adminRoutes = require('./src/routes/adminRoutes');
const workspaceRoutes = require('./src/routes/workspaceRoutes');
const publicRoutes = require('./src/routes/publicRoutes');
const profileRoutes = require('./src/routes/profileRoutes');
const issueReportRoutes = require('./src/routes/issueReportRoutes');

// ─── 1. Security headers (helmet) ─────────────────────────────────────────────
app.use(helmet({
    // Allow cross-origin embedding of Supabase signed-URL documents
    crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// ─── 2. CORS ──────────────────────────────────────────────────────────────────
const rawFrontendUrl = process.env.FRONTEND_URL || '';
const sanitizedFrontendUrl = rawFrontendUrl.replace(/\/+$/, '');

const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:5174',
];

if (sanitizedFrontendUrl) {
    allowedOrigins.push(sanitizedFrontendUrl);
    allowedOrigins.push(`${sanitizedFrontendUrl}/`);
}
String(process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean)
    .forEach((origin) => allowedOrigins.push(origin));

app.use(cors({
    origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin) || allowedOrigins.includes(origin.replace(/\/+$/, ''))) {
            return callback(null, true);
        }
        return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
}));

// ─── 3. Body parsing ──────────────────────────────────────────────────────────
app.use(express.json());

// ─── 4. Rate limiters ─────────────────────────────────────────────────────────

// General API limiter. Override intentionally through the environment when
// production traffic requires a different threshold.
const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Math.max(1, Number(process.env.GENERAL_RATE_LIMIT_MAX) || 100000000),
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    message: { status: 'error', message: 'Too many requests. Please try again later.' },
});

// Strict limiter for OTP and auth flows – 10 requests per 15 minutes per IP
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    message: { status: 'error', message: 'Too many authentication attempts. Please wait 15 minutes and try again.' },
});

app.use('/api', generalLimiter);

// Apply strict limiter to OTP / sensitive auth endpoints
app.use('/api/auth/verify-otp', authLimiter);
app.use('/api/auth/verify-reset-otp', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/google', authLimiter);

// ─── 5. Mount routes ──────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/issues', issueReportRoutes);

// Health check
const { pingDatabase, startDatabaseKeepalive } = require('./src/services/databaseKeepaliveService');

app.get('/', (req, res) => {
    res.send('AI StudyHub Backend is running.');
});

app.get('/api/health', async (req, res) => {
    const dbStatus = await pingDatabase({ maxRetries: 1 });
    const statusCode = dbStatus.healthy ? 200 : 503;
    res.status(statusCode).json({
        status: dbStatus.healthy ? 'ok' : 'degraded',
        timestamp: new Date().toISOString(),
        database: dbStatus,
    });
});

// ─── 6. Start server ──────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;

if (process.env.NODE_ENV !== 'production' || require.main === module) {
    app.listen(PORT, () => {
        console.log(`[🚀 Server] Listening at http://localhost:${PORT}`);
        startDatabaseKeepalive();
    });
}

module.exports = app;

