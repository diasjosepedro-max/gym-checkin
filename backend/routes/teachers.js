const router = require('express').Router();
const db     = require('../db');
const auth   = require('../middleware/auth');

router.use(auth);

// GET todos os professores
router.get('/', async (req, res) => {
  try {
    const { rows } = await db.query('SELECT * FROM teachers ORDER BY name');
    res.json(rows);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// POST criar professor
router.post('/', async (req, res) => {
  try {
    const { name } = req.body;
    const { rows } = await db.query(
      'INSERT INTO teachers (name) VALUES ($1) RETURNING *', [name]
    );
    res.json(rows[0]);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// DELETE remover professor
router.delete('/:id', async (req, res) => {
  try {
    await db.query('DELETE FROM teachers WHERE id=$1', [req.params.id]);
    res.json({ success: true });
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

module.exports = router;