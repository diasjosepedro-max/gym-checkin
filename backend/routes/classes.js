const router = require('express').Router();
const db     = require('../db');
const auth   = require('../middleware/auth');

router.use(auth);

db.query(`
  CREATE TABLE IF NOT EXISTS class_week_overrides (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    class_id UUID NOT NULL,
    week_date DATE NOT NULL,
    name VARCHAR(200),
    time VARCHAR(5),
    duration INTEGER,
    color VARCHAR(20),
    teacher_id UUID,
    UNIQUE(class_id, week_date)
  )
`).catch(() => {});

// Quando preenchida, a aula só existe nessa semana (sessão avulsa/esporádica)
// em vez de se repetir todas as semanas.
db.query(`ALTER TABLE classes ADD COLUMN IF NOT EXISTS one_time_week DATE`).catch(() => {});

// Permite mudar o dia da aula só para uma semana (ex: arrastar no calendário
// escolhendo "só esta semana"), sem alterar a aula permanente.
db.query(`ALTER TABLE class_week_overrides ADD COLUMN IF NOT EXISTS day INTEGER`).catch(() => {});

// Distingue a origem de uma sessão avulsa: TRUE se veio de uma aula permanente
// que foi temporariamente marcada como avulsa (botão "tornar avulsa") — depois
// de acontecer, volta sozinha a ser permanente. FALSE se foi criada já como
// avulsa de raiz — depois de acontecer, desaparece (não volta a lado nenhum).
db.query(`ALTER TABLE classes ADD COLUMN IF NOT EXISTS reverts_to_permanent BOOLEAN DEFAULT FALSE`).catch(() => {});

// GET overrides para uma semana
router.get('/overrides', async (req, res) => {
  try {
    const { week } = req.query;
    if (!week) return res.json([]);
    const { rows } = await db.query(`
      SELECT cwo.*, t.name AS teacher_name
      FROM class_week_overrides cwo
      LEFT JOIN teachers t ON cwo.teacher_id = t.id
      WHERE cwo.week_date = $1`, [week]);
    res.json(rows);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// GET todas as aulas com membros (permanentes + sessões avulsas ainda não decorridas)
router.get('/', async (req, res) => {
  try {
    // Antes de listar: qualquer sessão avulsa que veio de uma aula permanente
    // (reverts_to_permanent) e cujo dia agendado já passou volta sozinha a ser
    // permanente (one_time_week=NULL). As criadas já como avulsas de raiz não
    // entram aqui — continuam simplesmente escondidas pelo filtro abaixo depois
    // de passar o dia, e não revertem para lado nenhum.
    await db.query(`
      UPDATE classes SET one_time_week = NULL, reverts_to_permanent = false
      WHERE one_time_week IS NOT NULL AND reverts_to_permanent = true
        AND (one_time_week + day) < CURRENT_DATE
    `);

    // Uma sessão avulsa só desaparece depois do PRÓPRIO DIA agendado (one_time_week
    // + day dá a data exata), e não por já termos mudado de "semana corrente" —
    // isso evitava que uma sessão marcada para, p.ex., segunda-feira pudesse
    // desaparecer já no domingo anterior por o cálculo de semana ter avançado.
    const { rows: classes } = await db.query(`
      SELECT c.*, t.name AS teacher_name
      FROM classes c
      LEFT JOIN teachers t ON c.teacher_id = t.id
      WHERE c.one_time_week IS NULL OR (c.one_time_week + c.day) >= CURRENT_DATE
      ORDER BY c.day, c.time
    `);

    // Busca os membros de todas as aulas numa só query (em vez de uma por aula)
    const classIds = classes.map(c => c.id);
    const membersByClass = {};
    if (classIds.length) {
      const { rows: memberRows } = await db.query(
        `SELECT cm.class_id, m.id, m.name FROM class_members cm
         JOIN members m ON cm.member_id = m.id
         WHERE cm.class_id = ANY($1::uuid[])`, [classIds]
      );
      for (const row of memberRows) {
        (membersByClass[row.class_id] ??= []).push({ id: row.id, name: row.name });
      }
    }
    for (const cls of classes) {
      cls.allowed_members = membersByClass[cls.id] || [];
    }

    res.json(classes);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// POST criar aula
router.post('/', async (req, res) => {
  try {
    const { name, day, time, duration, teacher_id, color, allowed_members, one_time_week } = req.body;
    const { rows } = await db.query(
      `INSERT INTO classes (name, day, time, duration, teacher_id, color, one_time_week)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [name, day, time, duration || 60, teacher_id || null, color || '#85a800', one_time_week || null]
    );
    const cls = rows[0];

    // Adiciona membros permitidos
    if (allowed_members?.length) {
      for (const mid of allowed_members) {
        await db.query(
          'INSERT INTO class_members (class_id, member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [cls.id, mid]
        );
      }
    }
    res.json(cls);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// PUT atualizar aula
router.put('/:id', async (req, res) => {
  try {
    const { name, day, time, duration, teacher_id, color, allowed_members, one_time_week } = req.body;
    // one_time_week so muda se vier explicito no pedido (null = tornar
    // permanente, uma data = tornar avulsa); se nao vier, mantem o que ja tinha.
    // Só o botão "tornar avulsa/permanente" envia one_time_week explicitamente
    // (editar normalmente ou arrastar uma sessão avulsa nunca o enviam), por
    // isso é esse o sinal de que esta aula deve voltar sozinha a ser permanente
    // depois de acontecer (reverts_to_permanent), em vez de desaparecer.
    const { rows: cur } = await db.query('SELECT one_time_week, reverts_to_permanent FROM classes WHERE id=$1', [req.params.id]);
    const togglingType = 'one_time_week' in req.body;
    const finalOneTimeWeek = togglingType ? (one_time_week || null) : (cur[0]?.one_time_week || null);
    const finalRevertsToPermanent = togglingType ? !!finalOneTimeWeek : (cur[0]?.reverts_to_permanent || false);
    const { rows } = await db.query(
      `UPDATE classes SET name=$1, day=$2, time=$3, duration=$4,
       teacher_id=$5, color=$6, one_time_week=$7, reverts_to_permanent=$9 WHERE id=$8 RETURNING *`,
      [name, day, time, duration, teacher_id || null, color, finalOneTimeWeek, req.params.id, finalRevertsToPermanent]
    );

    // Atualiza membros
    await db.query('DELETE FROM class_members WHERE class_id=$1', [req.params.id]);
    if (allowed_members?.length) {
      for (const mid of allowed_members) {
        await db.query(
          'INSERT INTO class_members (class_id, member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [req.params.id, mid]
        );
      }
    }
    res.json(rows[0]);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// POST definir membros de aula a partir de clientes financeiros (find-or-create member)
router.post('/:id/set-financial-members', async (req, res) => {
  try {
    const { financial_client_ids } = req.body;
    await db.query('DELETE FROM class_members WHERE class_id=$1', [req.params.id]);
    for (const fcId of (financial_client_ids || [])) {
      const { rows: fc } = await db.query('SELECT name FROM financial_clients WHERE id=$1 AND active=true', [fcId]);
      if (!fc.length) continue;
      const name = fc[0].name;
      let { rows: existing } = await db.query("SELECT id FROM members WHERE lower(trim(name))=lower(trim($1))", [name]);
      let memberId;
      if (existing.length) {
        memberId = existing[0].id;
      } else {
        const { rows: nm } = await db.query('INSERT INTO members (name) VALUES ($1) RETURNING id', [name]);
        memberId = nm[0].id;
      }
      await db.query('INSERT INTO class_members (class_id, member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.params.id, memberId]);
    }
    res.json({ success: true });
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// POST override semanal de aula. Cada campo só é alterado se vier
// explicito no pedido (ex: mover só dia/hora não deve "congelar" o
// nome/cor/professor da aula nesse override, senão uma edição
// permanente feita depois deixa de aparecer nessa semana).
router.post('/:id/override', async (req, res) => {
  try {
    const { week_date, name, time, duration, color, teacher_id, day } = req.body;
    const { rows } = await db.query(`
      INSERT INTO class_week_overrides (class_id, week_date, name, time, duration, color, teacher_id, day)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (class_id, week_date) DO UPDATE SET
        name=COALESCE($3,class_week_overrides.name),
        time=COALESCE($4,class_week_overrides.time),
        duration=COALESCE($5,class_week_overrides.duration),
        color=COALESCE($6,class_week_overrides.color),
        teacher_id=COALESCE($7,class_week_overrides.teacher_id),
        day=COALESCE($8,class_week_overrides.day)
      RETURNING *`,
      [req.params.id, week_date, name ?? null, time ?? null, duration ?? null, color ?? null, teacher_id ?? null, day ?? null]
    );
    res.json(rows[0]);
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// DELETE override semanal de uma aula para uma semana específica. Usado
// quando uma alteração "para sempre" (editar sem "só esta semana", ou
// arrastar escolhendo "para sempre") deve substituir de vez um override
// temporário que já estivesse ativo nessa mesma semana — senão o override
// antigo continuava a "tapar" o valor novo até a semana acabar.
router.delete('/:id/override', async (req, res) => {
  try {
    const { week } = req.query;
    if (!week) return res.json({ success: true });
    await db.query('DELETE FROM class_week_overrides WHERE class_id=$1 AND week_date=$2', [req.params.id, week]);
    res.json({ success: true });
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

// DELETE remover aula
router.delete('/:id', async (req, res) => {
  try {
    await db.query('DELETE FROM classes WHERE id=$1', [req.params.id]);
    res.json({ success: true });
  } catch(e) { console.error(e); res.status(500).json({ error: 'Erro interno do servidor' }); }
});

module.exports = router;