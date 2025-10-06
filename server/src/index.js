import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import dnsRouter from './routes/dns.js';

// Load environment variables
dotenv.config();

const app = express();

// Parse JSON request bodies
app.use(express.json({ limit: '1mb' }));

// Configure CORS (allow multiple origins via comma-separated list)
const allowedOrigins = (process.env.CORS_ORIGINS || '*')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('CORS not allowed for this origin'));
    },
    credentials: true,
  })
);

// Health endpoint for uptime checks
app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// API routes
app.use('/api', dnsRouter);

// Global error handler
// Ensures consistent JSON error responses
app.use((err, req, res, next) => {
  const status = err.status || 500;
  res.status(status).json({ error: err.message || 'Internal Server Error' });
});

const PORT = Number(process.env.PORT || 5000);
app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`DNS Checker API listening on port ${PORT}`);
});
