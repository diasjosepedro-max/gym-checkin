const express   = require('express');
const cors      = require('cors');
const helmet    = require('helmet');
const rateLimit = require('express-rate-limit');
const path      = require('path');
require('dotenv').config();

const app = express();

// A app corre atrás do proxy reverso do Railway — sem isto, o req.ip (usado
// pelo rate limiter) via sempre o IP interno do proxy, não o do cliente real.
app.set('trust proxy', 1);

// crossOriginEmbedderPolicy desligado para não arriscar bloquear o carregamento
// das Google Fonts (@import no CSS) por via de COEP.
app.use(helmet({ crossOriginEmbedderPolicy: false }));

const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,https://gym-checkin-production.up.railway.app').split(',');

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error('CORS: origem não permitida'));
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.use(express.json());

const distPath = path.join(__dirname, '../frontend/dist');
app.use(express.static(distPath));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Demasiadas tentativas. Tenta novamente em 15 minutos.' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/auth/login', loginLimiter);

// Rotas
app.use('/api/auth',     require('./routes/auth'));
app.use('/api/members',  require('./routes/members'));
app.use('/api/teachers', require('./routes/teachers'));
app.use('/api/classes',  require('./routes/classes'));
app.use('/api/checkins', require('./routes/checkins'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/finance',    require('./routes/finance'));
app.use('/api/trainings',  require('./routes/trainings'));

// Health check
app.get('/health', (req, res) => res.json({ status: 'GYM API online' }));

// SPA fallback — serve React app for all non-API routes
app.get('/{*splat}', (req, res) => res.sendFile(path.join(distPath, 'index.html')));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Servidor a correr na porta ${PORT}`));