const router   = require('express').Router();
const db       = require('../db');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const auth     = require('../middleware/auth');

const SECRET = process.env.JWT_SECRET;
if (!SECRET) throw new Error('JWT_SECRET environment variable is not set');

const MIN_PASSWORD_LENGTH = 8;

// Hash "morto" usado só para igualar o tempo de resposta quando o email não
// existe, para que bcrypt.compare corra sempre e não dê para distinguir
// "email não existe" de "password errada" por temporização.
const DUMMY_HASH = '$2a$10$CwTycUXWue0Thq9StjUM0uJ8Z1l9b8nk8kHw7Z6k7rY1XJ8qjhzxq';

// POST /api/auth/register — só um utilizador já autenticado pode criar outro
router.post('/register', auth, async (req, res) => {
  try {
    const { email, password, name } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email e password obrigatórios' });
    if (password.length < MIN_PASSWORD_LENGTH) return res.status(400).json({ error: `A password tem de ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres` });
    const exists = await db.query('SELECT id FROM users WHERE email=$1', [email]);
    if (exists.rows.length) return res.status(400).json({ error: 'Email já registado' });
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await db.query(
      'INSERT INTO users (email, password, name) VALUES ($1,$2,$3) RETURNING id, email, name',
      [email, hash, name || email]
    );
    res.json({ user: rows[0] });
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const { rows } = await db.query('SELECT * FROM users WHERE email=$1', [email]);
    const user = rows[0];
    // Corre sempre o bcrypt.compare (contra um hash morto se o email não existir)
    // para o tempo de resposta não revelar se o email está ou não registado.
    const valid = await bcrypt.compare(password || '', user ? user.password : DUMMY_HASH);
    if (!user || !valid) return res.status(401).json({ error: 'Email ou password incorretos' });
    const token = jwt.sign({ id: user.id, email }, SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, email: user.email, name: user.name } });
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// GET /api/auth/me
router.get('/me', require('../middleware/auth'), async (req, res) => {
  try {
    const { rows } = await db.query('SELECT id, email, name FROM users WHERE id=$1', [req.user.id]);
    res.json(rows[0]);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// GET /api/auth/users
router.get('/users', require('../middleware/auth'), async (req, res) => {
  try {
    const { rows } = await db.query('SELECT id, email, name, created_at FROM users ORDER BY created_at');
    res.json(rows);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// PUT /api/auth/password — o próprio utilizador muda a sua password
router.put('/password', auth, async (req, res) => {
  try {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) return res.status(400).json({ error: 'Password atual e nova são obrigatórias' });
    if (new_password.length < MIN_PASSWORD_LENGTH) return res.status(400).json({ error: `A nova password tem de ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres` });
    const { rows } = await db.query('SELECT password FROM users WHERE id=$1', [req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Utilizador não encontrado' });
    const valid = await bcrypt.compare(current_password, rows[0].password);
    if (!valid) return res.status(401).json({ error: 'Password atual incorreta' });
    const hash = await bcrypt.hash(new_password, 10);
    await db.query('UPDATE users SET password=$1 WHERE id=$2', [hash, req.user.id]);
    res.json({ success: true });
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// DELETE /api/auth/users/:id
router.delete('/users/:id', require('../middleware/auth'), async (req, res) => {
  try {
    if (req.user.id === req.params.id) return res.status(400).json({ error: 'Não podes remover a tua própria conta' });
    await db.query('DELETE FROM users WHERE id=$1', [req.params.id]);
    res.json({ success: true });
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

module.exports = router;