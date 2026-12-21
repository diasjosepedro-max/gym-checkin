import { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { Calendar, Repeat, Trash2, User, Pencil } from 'lucide-react';
import api from '../api';
import { toast, confirmDialog } from '../feedback';

const DAYS   = ['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo'];
const DSHORT = ['SEG','TER','QUA','QUI','SEX','SÁB','DOM'];
const PALETTE = ['#C49A2A','#e74c3c','#1abc9c','#f39c12','#8e44ad','#e67e22','#16a085','#e91e63','#2980b9','#d35400','#27ae60','#f1c40f'];
const S = 6, E = 22, TW = 40, HEADER_H = 34, MIN_PX = 24;

function todayKey() { return new Date().toISOString().slice(0,10); }
function todayIdx() { const d = new Date().getDay(); return d === 0 ? 6 : d - 1; }
function toMins(t)  { const [h,m] = t.split(':').map(Number); return h*60+m; }
function getWeekMonday() {
  const d = new Date();
  const day = d.getDay() || 7;
  if (day !== 1) d.setDate(d.getDate() - (day - 1));
  return d.toISOString().slice(0, 10);
}

function positionClasses(dayCls) {
  if (!dayCls.length) return [];
  const sorted = [...dayCls].sort((a,b) => toMins(a.time) - toMins(b.time));
  const cols = [], assgn = [];
  for (const cls of sorted) {
    const s = toMins(cls.time), e = s + cls.duration;
    let ci = cols.findIndex(end => end <= s);
    if (ci === -1) { ci = cols.length; cols.push(e); } else cols[ci] = e;
    assgn.push({ cls, ci });
  }
  return assgn.map(a => {
    const s = toMins(a.cls.time), e = s + a.cls.duration;
    const sim = assgn.filter(b => { const bs = toMins(b.cls.time), be = bs + b.cls.duration; return bs < e && be > s; });
    const n = Math.max(...sim.map(c => c.ci)) + 1;
    return { cls: a.cls, lp: (a.ci/n)*100, wp: (1/n)*100 };
  });
}

export default function Schedule({ members, teachers, classes, reload }) {
  const [modal, setModal]           = useState(null);
  const [overrides, setOverrides]   = useState([]);
  const [financialClients, setFinancialClients] = useState([]);
  const [addClientVal, setAddClientVal]         = useState('');
  const [editing, setEditing]   = useState(false);
  const [editForm, setEditForm] = useState({});
  const [weekOnly, setWeekOnly] = useState(false);
  const [busy, setBusy] = useState(new Set());
  const scrollRef = useRef(null);
  const [boxH, setBoxH] = useState(null);
  const [rowPx, setRowPx] = useState(44);
  // Criar nova sessão a partir de um clique numa célula vazia do calendário
  const [newSlot, setNewSlot] = useState(null); // { day }
  const [newForm, setNewForm] = useState({ name:'', time:'08:00', duration:60, teacher_id:'', color:PALETTE[0], sporadic:true, members:[] });
  const [newAddClientVal, setNewAddClientVal] = useState('');
  // Alternar entre vista semanal (quadro) e vista dia-a-dia (lista)
  const [viewMode, setViewMode] = useState('week');
  const [dayIdx, setDayIdx] = useState(todayIdx());
  const scale = rowPx / 60; // px por minuto, derivado da altura de linha medida
  // Arrastar uma aula para outro dia/hora
  const gridRef = useRef(null);
  const [drag, setDrag] = useState(null); // { cls, pointerId, dragging, startX, startY, dayIdx, time }
  const [moveChoice, setMoveChoice] = useState(null); // { cls, dayIdx, time }
  const justDraggedRef = useRef(false);
  const DRAG_THRESHOLD = 6;
  const isBusy = k => busy.has(k);
  const run = async (key, fn) => {
    if (busy.has(key)) return;
    setBusy(p => new Set(p).add(key));
    try { await fn(); } finally {
      setBusy(p => { const s = new Set(p); s.delete(key); return s; });
    }
  };
  const today = todayKey();
  const tIdx  = todayIdx();

  useEffect(() => { loadOverrides(); loadFinancialClients(); }, []);

  // Mede o espaço vertical disponível para o quadro caber sem scroll,
  // e deriva a altura de cada linha de hora a partir desse espaço.
  useLayoutEffect(() => {
    function recompute() {
      const el = scrollRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const available = Math.max(HEADER_H + MIN_PX*(E-S)*0.6, window.innerHeight - top - 10);
      setBoxH(available);
      setRowPx(Math.max(MIN_PX, Math.floor((available - HEADER_H) / (E - S))));
    }
    // Agrupa chamadas repetidas de "resize" (que podem disparar dezenas de
    // vezes por segundo ao arrastar o canto da janela) para no máximo uma
    // vez por frame, em vez de recalcular o layout a cada pixel.
    let rafId = null;
    function onResize() {
      if (rafId) return;
      rafId = requestAnimationFrame(() => { rafId = null; recompute(); });
    }
    recompute();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    document.fonts?.ready?.then(recompute).catch(() => {});
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    if (modal && !editing) {
      const updated = effectiveClasses.find(c => c.id === modal.id);
      if (updated) setModal(updated);
    }
  }, [classes]);

  async function loadOverrides() {
    try {
      const { data } = await api.get(`/classes/overrides?week=${getWeekMonday()}`);
      setOverrides(data);
    } catch {}
  }

  // Remove um eventual override "só esta semana" desta aula. Usado sempre que
  // uma alteração é feita "para sempre" (editar sem marcar "só esta semana",
  // ou arrastar escolhendo "para sempre"), para o valor novo não continuar a
  // ser tapado pelo override antigo até a semana acabar.
  async function clearThisWeekOverride(classId) {
    try { await api.delete(`/classes/${classId}/override`, { params: { week: getWeekMonday() } }); } catch {}
    await loadOverrides();
  }

  // Aplica overrides semanais sobre as aulas base
  const effectiveClasses = classes.map(c => {
    const ov = overrides.find(o => o.class_id === c.id);
    if (!ov) return c;
    return { ...c, day: ov.day ?? c.day, name: ov.name ?? c.name, time: ov.time ?? c.time, duration: ov.duration ?? c.duration, color: ov.color ?? c.color, teacher_id: ov.teacher_id ?? c.teacher_id, teacher_name: ov.teacher_name ?? c.teacher_name };
  });

  const dayClassesSorted = effectiveClasses.filter(c => c.day === dayIdx).sort((a,b) => toMins(a.time) - toMins(b.time));

  async function loadFinancialClients() {
    try {
      const { data } = await api.get('/finance/clients');
      setFinancialClients(data.filter(c => c.active));
    } catch {}
  }

  function openModal(cls) {
    setModal(cls);
    setEditing(false);
    setAddClientVal('');
  }

  function openEdit() {
    if (!modal) return;
    setEditForm({
      name: modal.name,
      day: modal.day,
      time: modal.time,
      duration: modal.duration,
      color: modal.color || '#85a800',
      teacher_id: modal.teacher_id || '',
      allowed_members: (modal.allowed_members || []).map(m => m.id),
    });
    setWeekOnly(false);
    setEditing(true);
  }

  function toggleEditMember(id) {
    setEditForm(f => ({
      ...f,
      allowed_members: f.allowed_members.includes(id)
        ? f.allowed_members.filter(m => m !== id)
        : [...f.allowed_members, id]
    }));
  }

  async function saveEdit() {
    try {
      if (weekOnly) {
        await api.post(`/classes/${modal.id}/override`, {
          week_date: getWeekMonday(),
          day: editForm.day,
          name: editForm.name,
          time: editForm.time,
          duration: editForm.duration,
          color: editForm.color,
          teacher_id: editForm.teacher_id || null,
        });
        await loadOverrides();
      } else {
        await api.put(`/classes/${modal.id}`, {
          name: editForm.name,
          day: editForm.day,
          time: editForm.time,
          duration: editForm.duration,
          color: editForm.color,
          teacher_id: editForm.teacher_id || null,
          allowed_members: editForm.allowed_members,
        });
        // Edição "para sempre": um override ativo nesta semana não pode
        // continuar a tapar os valores novos até a semana acabar.
        await clearThisWeekOverride(modal.id);
        await reload();
      }
      setEditing(false);
      setModal(null);
      toast('Aula atualizada!');
    } catch(e) {
      toast('Erro ao guardar: ' + (e.response?.data?.error || e.message), 'error');
    }
  }

  async function removeClass() {
    if (!modal) return;
    const msg = modal.one_time_week
      ? `Remover esta sessão avulsa "${modal.name}"?`
      : `Remover "${modal.name}" definitivamente? Deixa de aparecer em todas as semanas.`;
    if (!await confirmDialog(msg, { title:'Remover aula', danger:true, confirmLabel:'Remover' })) return;
    await run(`del-${modal.id}`, async () => {
      try {
        await api.delete(`/classes/${modal.id}`);
        setModal(null);
        await reload();
        toast('Aula removida.');
      } catch(e) {
        toast('Erro ao remover: ' + (e.response?.data?.error || e.message), 'error');
      }
    });
  }

  // Troca entre aula permanente e sessão avulsa (sem mexer em mais nada)
  async function toggleClassType() {
    if (!modal) return;
    const turningPermanent = !!modal.one_time_week;
    const msg = turningPermanent
      ? `Tornar "${modal.name}" permanente? Passa a repetir-se todas as semanas a partir de agora.`
      : `Tornar "${modal.name}" avulsa? Deixa de se repetir - só continua a existir nesta semana.`;
    if (!await confirmDialog(msg, { title:'Mudar tipo de aula' })) return;
    await run(`type-${modal.id}`, async () => {
      try {
        await api.put(`/classes/${modal.id}`, {
          name: modal.name, day: modal.day, time: modal.time, duration: modal.duration,
          teacher_id: modal.teacher_id || null, color: modal.color,
          allowed_members: (modal.allowed_members || []).map(m => m.id),
          one_time_week: turningPermanent ? null : getWeekMonday(),
        });
        await clearThisWeekOverride(modal.id);
        setModal(null);
        await reload();
        toast(turningPermanent ? 'Agora é permanente!' : 'Agora é avulsa!');
      } catch(e) {
        toast('Erro ao mudar: ' + (e.response?.data?.error || e.message), 'error');
      }
    });
  }

  async function addToClass() {
    if (!addClientVal || !modal) return;
    const fc = financialClients.find(c => c.id === addClientVal);
    if (!fc) return;
    await run(`add-${modal.id}`, async () => {
      setModal(prev => ({
        ...prev,
        allowed_members: [...(prev.allowed_members || []), { id: 'tmp-' + fc.id, name: fc.name }],
      }));
      setAddClientVal('');
      const currentFcIds = (modal.allowed_members || []).map(m => {
        const f = financialClients.find(c => c.name.toLowerCase().trim() === m.name.toLowerCase().trim());
        return f?.id;
      }).filter(Boolean);
      await api.post(`/classes/${modal.id}/set-financial-members`, {
        financial_client_ids: [...new Set([...currentFcIds, addClientVal])],
      });
      await reload();
    });
  }

  async function removeFromClass(member) {
    if (!modal) return;
    await run(`rem-${member.id}`, async () => {
      setModal(prev => ({
        ...prev,
        allowed_members: (prev.allowed_members || []).filter(m => m.id !== member.id),
      }));
      const remainingFcIds = (modal.allowed_members || [])
        .filter(m => m.id !== member.id)
        .map(m => {
          const f = financialClients.find(c => c.name.toLowerCase().trim() === m.name.toLowerCase().trim());
          return f?.id;
        }).filter(Boolean);
      try {
        await api.post(`/classes/${modal.id}/set-financial-members`, { financial_client_ids: remainingFcIds });
        await reload();
      } catch {
        await reload();
      }
    });
  }

  // Clicar numa célula vazia do calendário abre o popup de nova sessão
  function handleSlotClick(e, dayIdx) {
    if (justDraggedRef.current) { justDraggedRef.current = false; return; }
    const rect = e.currentTarget.getBoundingClientRect();
    let mins = S*60 + (e.clientY - rect.top) / scale;
    mins = Math.max(S*60, Math.min(E*60-15, Math.round(mins/15)*15));
    const time = `${String(Math.floor(mins/60)).padStart(2,'0')}:${String(mins%60).padStart(2,'0')}`;
    setNewForm({ name:'', time, duration:60, teacher_id:'', color:PALETTE[0], sporadic:true, members:[] });
    setNewAddClientVal('');
    setNewSlot({ day: dayIdx });
  }

  // Converte uma posição de ponteiro (coordenadas do ecrã) em dia+hora do quadro
  function pointToDayTime(clientX, clientY) {
    const rect = gridRef.current.getBoundingClientRect();
    const colWidth = (rect.width - TW) / 7;
    let dayIdx = Math.floor((clientX - rect.left - TW) / colWidth);
    dayIdx = Math.max(0, Math.min(6, dayIdx));
    let mins = S*60 + (clientY - rect.top - HEADER_H) / scale;
    mins = Math.max(S*60, Math.min(E*60-15, Math.round(mins/15)*15));
    const time = `${String(Math.floor(mins/60)).padStart(2,'0')}:${String(mins%60).padStart(2,'0')}`;
    return { dayIdx, time };
  }

  function handleClassPointerDown(e, cls) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ cls, pointerId: e.pointerId, dragging:false, startX:e.clientX, startY:e.clientY, dayIdx:cls.day, time:cls.time });
  }

  function handleClassPointerMove(e) {
    setDrag(d => {
      if (!d || e.pointerId !== d.pointerId) return d;
      const dx = e.clientX - d.startX, dy = e.clientY - d.startY;
      if (!d.dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return d;
      const { dayIdx, time } = pointToDayTime(e.clientX, e.clientY);
      return { ...d, dragging:true, dayIdx, time };
    });
  }

  function handleClassPointerUp(e) {
    setDrag(d => {
      if (!d || e.pointerId !== d.pointerId) return null;
      if (d.dragging) {
        justDraggedRef.current = true;
        if (d.dayIdx !== d.cls.day || d.time !== d.cls.time) {
          if (d.cls.one_time_week) {
            moveClass(d.cls, d.dayIdx, d.time, true);
          } else {
            setMoveChoice({ cls: d.cls, dayIdx: d.dayIdx, time: d.time });
          }
        }
      }
      return null;
    });
  }

  // Move uma aula para outro dia/hora. direct=true altera a aula permanente;
  // direct=false cria um override só para a semana atual (ou move uma aula
  // avulsa, que já é só desta semana por natureza).
  async function moveClass(cls, newDay, newTime, direct) {
    try {
      if (direct) {
        await api.put(`/classes/${cls.id}`, {
          name: cls.name, day: newDay, time: newTime, duration: cls.duration,
          teacher_id: cls.teacher_id || null, color: cls.color,
          allowed_members: (cls.allowed_members || []).map(m => m.id),
        });
        // Mover "para sempre": idem, substitui de vez um override desta semana.
        await clearThisWeekOverride(cls.id);
        await reload();
      } else {
        // Só altera dia/hora para esta semana — não "congela" nome/cor/
        // professor, para que uma edição permanente feita depois continue
        // a aparecer nesta semana mesmo com o dia/hora substituído.
        await api.post(`/classes/${cls.id}/override`, {
          week_date: getWeekMonday(), day: newDay, time: newTime,
        });
        await loadOverrides();
      }
      toast('Aula movida!');
    } catch(e) {
      toast('Erro ao mover: ' + (e.response?.data?.error || e.message), 'error');
    }
  }

  function addNewSlotMember() {
    if (!newAddClientVal) return;
    const fc = financialClients.find(c => c.id === newAddClientVal);
    if (!fc) return;
    setNewForm(f => f.members.some(m=>m.id===fc.id) ? f : { ...f, members: [...f.members, { id: fc.id, name: fc.name }] });
    setNewAddClientVal('');
  }

  // Abre o popup de nova sessão a partir da vista dia-a-dia (sem coordenadas de clique)
  function openNewSlotForDay(d) {
    setNewForm({ name:'', time:'08:00', duration:60, teacher_id:'', color:PALETTE[0], sporadic:true, members:[] });
    setNewAddClientVal('');
    setNewSlot({ day: d });
  }

  async function createNewSlot() {
    if (!newForm.name.trim() || !newSlot) return;
    try {
      const payload = {
        name: newForm.name.trim(), day: newSlot.day, time: newForm.time, duration: newForm.duration,
        teacher_id: newForm.teacher_id || null, color: newForm.color,
      };
      if (newForm.sporadic) payload.one_time_week = getWeekMonday();
      const { data: cls } = await api.post('/classes', payload);
      if (newForm.members.length) {
        await api.post(`/classes/${cls.id}/set-financial-members`, { financial_client_ids: newForm.members.map(m=>m.id) });
      }
      setNewSlot(null);
      await reload();
      toast('Sessão criada!');
    } catch(e) {
      toast('Erro ao criar: ' + (e.response?.data?.error || e.message), 'error');
    }
  }

  return (
    <div>
      <div className="sec-title">
        <span>{viewMode === 'week' ? 'QUADRO SEMANAL' : 'VISTA DIÁRIA'}</span>
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          <div style={{ display:'flex', gap:3, background:'var(--card2)', padding:3, borderRadius:8 }}>
            <button onClick={()=>setViewMode('week')} style={{ fontSize:10, fontWeight:700, letterSpacing:1, padding:'5px 11px', borderRadius:6, border:'none', cursor:'pointer', background:viewMode==='week'?'var(--accent)':'transparent', color:viewMode==='week'?'#fff':'var(--muted)' }}>SEMANA</button>
            <button onClick={()=>setViewMode('day')} style={{ fontSize:10, fontWeight:700, letterSpacing:1, padding:'5px 11px', borderRadius:6, border:'none', cursor:'pointer', background:viewMode==='day'?'var(--accent)':'transparent', color:viewMode==='day'?'#fff':'var(--muted)' }}>DIA</button>
          </div>
          <span className="today-label">{new Date().toLocaleDateString('pt-PT',{weekday:'long',day:'numeric',month:'long'}).toUpperCase()}</span>
        </div>
      </div>

      {viewMode === 'day' ? (
        <div>
          <div style={{ display:'flex', gap:6, marginBottom:14, overflowX:'auto', paddingBottom:2 }}>
            {DAYS.map((_,i) => {
              const isSel = i === dayIdx;
              const isT = i === tIdx;
              return (
                <button key={i} onClick={()=>setDayIdx(i)} style={{ flex:'1 1 0', minWidth:48, textAlign:'center', padding:'8px 4px', borderRadius:8, cursor:'pointer', border:isSel?'1px solid var(--accent)':'1px solid var(--border)', background:isSel?'var(--accent-bg)':'var(--card)' }}>
                  <div style={{ fontSize:10, fontWeight:900, letterSpacing:1, color:isSel?'var(--accent)':(isT?'var(--accent)':'var(--muted)') }}>{DSHORT[i]}</div>
                  {isT && <div style={{ fontSize:7, color:'var(--accent)', fontWeight:700, marginTop:1 }}>HOJE</div>}
                </button>
              );
            })}
          </div>

          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:10, flexWrap:'wrap', gap:8 }}>
            <div style={{ fontFamily:'Playfair Display, Georgia, serif', fontSize:18, fontWeight:700 }}>{DAYS[dayIdx]}</div>
            <button onClick={()=>openNewSlotForDay(dayIdx)} style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:11, fontWeight:700, padding:'6px 12px', borderRadius:8, cursor:'pointer', background:'var(--accent-bg)', border:'1px solid var(--accent)', color:'var(--accent)' }}>+ Nova sessão</button>
          </div>

          {dayClassesSorted.length === 0 ? (
            <p style={{ fontFamily:'monospace', fontSize:12, color:'var(--muted)', textAlign:'center', padding:'30px 0' }}>Sem sessões neste dia</p>
          ) : dayClassesSorted.map(cls => {
            const color = cls.color || '#85a800';
            const total = (cls.allowed_members || []).length;
            const endMins = toMins(cls.time) + cls.duration;
            const endTime = `${String(Math.floor(endMins/60)).padStart(2,'0')}:${String(endMins%60).padStart(2,'0')}`;
            return (
              <div key={cls.id} onClick={()=>openModal(cls)} style={{ display:'flex', alignItems:'center', gap:12, padding:'12px 14px', marginBottom:8, background:'var(--card)', border:'1px solid var(--border)', borderLeft:`4px solid ${color}`, borderRadius:10, cursor:'pointer' }}>
                <div style={{ fontFamily:'monospace', fontSize:12, fontWeight:700, color, minWidth:92 }}>{cls.time}–{endTime}</div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontWeight:700, fontSize:14, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                    {cls.name}
                    {cls.one_time_week && <Calendar size={10} style={{ marginLeft:5, opacity:.7, verticalAlign:-1 }}/>}
                  </div>
                  {cls.teacher_name && <div style={{ display:'flex', alignItems:'center', gap:4, fontSize:11, color:'var(--muted)', marginTop:2 }}><User size={10}/> {cls.teacher_name}</div>}
                </div>
                {total > 0 && <div style={{ fontFamily:'monospace', fontSize:10, color:'var(--muted)', whiteSpace:'nowrap' }}>{total} cliente{total !== 1 ? 's' : ''}</div>}
              </div>
            );
          })}
        </div>
      ) : (
      <div className="sch-scroll" ref={scrollRef} style={boxH ? { height:boxH, overflow:'hidden' } : undefined}>
        <div ref={gridRef} className="sch-grid" style={{ gridTemplateColumns: `${TW}px repeat(7,1fr)`, gridTemplateRows: `${HEADER_H}px repeat(${E-S},${rowPx}px)`, height:'100%' }}>

          <div style={{ gridColumn:1, gridRow:1, position:'sticky', top:0, left:0, zIndex:30, background:'var(--card)', borderRight:'1px solid var(--border)', borderBottom:'2px solid var(--border2)' }}/>

          {DAYS.map((_,i) => {
            const isT = i === tIdx;
            return (
              <div key={i} style={{ gridColumn:i+2, gridRow:1, position:'sticky', top:0, zIndex:20, background: isT ? 'rgba(133,168,0,0.07)' : 'var(--card)', borderRight:'1px solid var(--border)', borderBottom:`2px solid ${isT?'var(--accent)':'var(--border2)'}`, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:1, overflow:'hidden' }}>
                <span style={{ fontWeight:900, fontSize:11, letterSpacing:1, color: isT ? 'var(--accent)' : 'var(--muted)' }}>{DSHORT[i]}</span>
                {isT && <span style={{ fontSize:7, background:'var(--accent)', color:'#fff', padding:'0 4px', borderRadius:8, fontWeight:700, lineHeight:1.4 }}>HOJE</span>}
              </div>
            );
          })}

          {Array.from({length: E-S}, (_,h) => (
            <div key={h} style={{ gridColumn:1, gridRow:h+2, position:'sticky', left:0, zIndex:10, background:'var(--card)', borderRight:'1px solid var(--border)', borderBottom:'1px solid var(--border)', display:'flex', alignItems:'flex-start', justifyContent:'flex-end', padding:'2px 4px 0 0', overflow:'hidden' }}>
              <span style={{ fontFamily:'monospace', fontSize:8, color:'var(--dim)' }}>{String(S+h).padStart(2,'0')}:00</span>
            </div>
          ))}

          {DAYS.map((_,dayIdx) => {
            const isT = dayIdx === tIdx;
            const now = new Date();
            const nowM = now.getHours()*60 + now.getMinutes();
            const dayCls = effectiveClasses.filter(c => c.day === dayIdx);

            return (
              <div key={dayIdx} onClick={e=>handleSlotClick(e, dayIdx)} style={{ gridColumn:dayIdx+2, gridRow:`2/${E-S+2}`, position:'relative', cursor:'pointer', borderRight:'1px solid var(--border)', backgroundImage:`repeating-linear-gradient(to bottom,transparent 0,transparent ${rowPx-1}px,var(--border) ${rowPx-1}px,var(--border) ${rowPx}px)`, backgroundColor: isT ? 'rgba(133,168,0,0.03)' : undefined }}>

                {isT && nowM > S*60 && nowM < E*60 && (
                  <>
                    <div style={{ position:'absolute', left:-4, top:(nowM-S*60)*scale-4, width:8, height:8, borderRadius:'50%', background:'var(--accent)', zIndex:6, pointerEvents:'none' }}/>
                    <div style={{ position:'absolute', left:0, right:0, top:(nowM-S*60)*scale, height:2, background:'var(--accent)', zIndex:5, pointerEvents:'none', opacity:.8 }}/>
                  </>
                )}

                {drag?.dragging && drag.dayIdx === dayIdx && (() => {
                  const top = (toMins(drag.time) - S*60) * scale;
                  const h = Math.max(drag.cls.duration * scale, 20);
                  return (
                    <div style={{ position:'absolute', top:top+1, left:2, right:2, height:h-2, background:`${drag.cls.color||'#85a800'}33`, border:`2px dashed ${drag.cls.color||'#85a800'}`, borderRadius:6, zIndex:8, pointerEvents:'none' }}>
                      <div style={{ fontSize:9, fontWeight:700, padding:'3px 5px', color:drag.cls.color||'#85a800' }}>{drag.time}</div>
                    </div>
                  );
                })()}

                {positionClasses(dayCls).map(({ cls, lp, wp }) => {
                  const top  = (toMins(cls.time) - S*60) * scale;
                  const h    = Math.max(cls.duration * scale, 20);
                  const total = (cls.allowed_members || []).length;
                  const color = cls.color || '#85a800';
                  const compact = h < 46;
                  const hasOverride = overrides.some(o => o.class_id === cls.id);
                  const isDraggingThis = drag?.dragging && drag.cls.id === cls.id;

                  return (
                    <div key={cls.id}
                      onClick={e=>{ e.stopPropagation(); if (justDraggedRef.current) { justDraggedRef.current = false; return; } openModal(cls); }}
                      onPointerDown={e=>handleClassPointerDown(e, cls)}
                      onPointerMove={handleClassPointerMove}
                      onPointerUp={handleClassPointerUp}
                      onPointerCancel={handleClassPointerUp}
                      style={{ position:'absolute', top:top+1, left:`calc(${lp}% + 2px)`, width:`calc(${wp}% - 4px)`, height:h-2, background:`${color}1c`, border:`1px solid ${color}55`, borderLeft:`3px solid ${color}`, borderRadius:6, cursor:'grab', overflow:'hidden', padding: compact ? '2px 4px' : '5px 7px', touchAction:'none', opacity:isDraggingThis?0.35:1 }}>
                      <div style={{ fontWeight:700, fontSize:compact?10:12, color:'var(--text)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                        {cls.name.toUpperCase()}
                        {hasOverride && <span style={{ fontSize:8, marginLeft:3, opacity:.7 }}>~</span>}
                        {cls.one_time_week && <Calendar size={8} style={{ marginLeft:3, opacity:.7, verticalAlign:-1 }}/>}
                      </div>
                      <div style={{ fontFamily:'monospace', fontSize:compact?8:9, color, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{cls.time}</div>
                      {h >= 54 && total > 0 && <div style={{ fontFamily:'monospace', fontSize:8, color:'var(--muted)', marginTop:3 }}>{total} cliente{total !== 1 ? 's' : ''}</div>}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      )}

      {/* Modal */}
      {modal && (
        <div className="modal-overlay" onClick={() => { setModal(null); setEditing(false); }}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-header">
              <div>
                <div className="modal-title">{editing ? 'EDITAR AULA' : modal.name.toUpperCase()}</div>
                {!editing && <div style={{ fontFamily:'monospace', fontSize:12, color: modal.color }}>{DAYS[modal.day]} · {modal.time} · {modal.duration}min</div>}
                {!editing && modal.teacher_name && <div style={{ display:'flex', alignItems:'center', gap:5, fontFamily:'monospace', fontSize:11, color:'var(--muted)', marginTop:4 }}><User size={11}/> {modal.teacher_name}</div>}
                {!editing && modal.one_time_week && (
                  <div style={{ display:'flex', alignItems:'center', gap:5, fontSize:10, fontWeight:700, color:'var(--accent)', marginTop:4 }}>
                    <Calendar size={11}/> {modal.reverts_to_permanent ? 'Sessão avulsa — volta ao horário normal depois de hoje' : 'Sessão avulsa — desaparece depois de hoje'}
                  </div>
                )}
              </div>
              <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
                {!editing && (
                  <>
                    <button onClick={openEdit} style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:11, padding:'5px 12px', borderRadius:6, cursor:'pointer', background:'var(--card2)', border:'1px solid var(--border)', color:'var(--muted)', fontWeight:500 }}><Pencil size={12}/> Editar</button>
                    <button disabled={isBusy(`type-${modal.id}`)} onClick={toggleClassType} title={modal.one_time_week ? 'Tornar permanente (repete todas as semanas)' : 'Tornar avulsa (só esta semana)'} style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:11, padding:'5px 12px', borderRadius:6, cursor:'pointer', background:'var(--accent-bg)', border:'1px solid var(--accent)', color:'var(--accent)', fontWeight:500 }}>
                      {isBusy(`type-${modal.id}`) ? '…' : (modal.one_time_week ? <Repeat size={12}/> : <Calendar size={12}/>)}
                      {modal.one_time_week ? 'Tornar permanente' : 'Tornar avulsa'}
                    </button>
                    <button disabled={isBusy(`del-${modal.id}`)} onClick={removeClass} style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:11, padding:'5px 12px', borderRadius:6, cursor:'pointer', background:'var(--red-bg)', border:'1px solid var(--red-b)', color:'var(--red)', fontWeight:500 }}>{isBusy(`del-${modal.id}`) ? '…' : <Trash2 size={12}/>} Remover</button>
                  </>
                )}
                <button className="modal-close" onClick={() => { setModal(null); setEditing(false); }}>×</button>
              </div>
            </div>

            {/* Modo edição */}
            {editing && (
              <div>
                <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))', gap:8, marginBottom:10 }}>
                  <div>
                    <div className="modal-label">NOME</div>
                    <input className="input" value={editForm.name} onChange={e=>setEditForm(f=>({...f,name:e.target.value}))}/>
                  </div>
                  <div>
                    <div className="modal-label">DIA</div>
                    <select className="input" value={editForm.day} onChange={e=>setEditForm(f=>({...f,day:+e.target.value}))}>
                      {DAYS.map((d,i)=><option key={i} value={i}>{d}</option>)}
                    </select>
                  </div>
                  <div>
                    <div className="modal-label">HORA</div>
                    <input className="input" type="time" value={editForm.time} onChange={e=>setEditForm(f=>({...f,time:e.target.value}))}/>
                  </div>
                  <div>
                    <div className="modal-label">DURAÇÃO (min)</div>
                    <input className="input" type="number" min="15" max="180" step="15" value={editForm.duration} onChange={e=>setEditForm(f=>({...f,duration:+e.target.value}))}/>
                  </div>
                  <div>
                    <div className="modal-label">PROFESSOR</div>
                    <select className="input" value={editForm.teacher_id} onChange={e=>setEditForm(f=>({...f,teacher_id:e.target.value}))}>
                      <option value="">— sem professor —</option>
                      {teachers.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </div>
                </div>

                <div className="modal-label">COR</div>
                <div style={{ display:'flex', flexWrap:'wrap', gap:7, marginBottom:12 }}>
                  {PALETTE.map(c=>(
                    <div key={c} onClick={()=>setEditForm(f=>({...f,color:c}))} style={{ width:22, height:22, borderRadius:'50%', background:c, cursor:'pointer', border:editForm.color===c?'3px solid var(--text)':'3px solid transparent' }}/>
                  ))}
                </div>

                {!modal.one_time_week && (
                  <label style={{ display:'flex', alignItems:'center', gap:8, fontSize:12, cursor:'pointer', marginBottom:12, padding:'10px 12px', background:'var(--accent-bg)', border:'1px solid var(--accent)', borderRadius:8 }}>
                    <input type="checkbox" checked={weekOnly} onChange={e=>setWeekOnly(e.target.checked)}/>
                    <div>
                      <span style={{ color:'var(--accent)', fontWeight:600 }}>Só para esta semana</span>
                      <span style={{ color:'var(--muted)', fontSize:10, marginLeft:8 }}>alteração temporária</span>
                    </div>
                  </label>
                )}

                {!weekOnly && (
                  <>
                    <div className="modal-label">MEMBROS COM ACESSO</div>
                    <div style={{ marginBottom:12 }}>
                      {members.map(m => {
                        const on = editForm.allowed_members.includes(m.id);
                        const color = editForm.color || '#85a800';
                        return (
                          <button key={m.id} className="tag-btn" onClick={() => toggleEditMember(m.id)} style={on ? { background:`${color}22`, borderColor:`${color}88`, color } : {}}>
                            {on ? '✓ ' : '+ '}{m.name}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}

                <div style={{ display:'flex', gap:8 }}>
                  <button disabled={isBusy('save-edit')} className="green-btn" onClick={()=>run('save-edit',saveEdit)}>{isBusy('save-edit')?'…':'GUARDAR'}</button>
                  <button onClick={() => setEditing(false)} style={{ background:'none', border:'1px solid var(--border)', color:'var(--muted)', borderRadius:8, padding:'6px 14px', fontSize:11, cursor:'pointer' }}>Cancelar</button>
                </div>
              </div>
            )}

            {/* Alocação de clientes */}
            {!editing && (
              <>
                <div className="modal-label">CLIENTES ALOCADOS</div>
                {(modal.allowed_members || []).length === 0
                  ? <p style={{ fontFamily:'monospace', fontSize:11, color:'var(--muted)', margin:'4px 0 12px' }}>Nenhum cliente alocado</p>
                  : (modal.allowed_members || []).map(m => (
                      <div key={m.id} style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'9px 12px', background:'var(--card2)', border:'1px solid var(--border)', borderRadius:8, marginBottom:6 }}>
                        <span style={{ fontWeight:600, fontSize:15 }}>{m.name}</span>
                        <button
                          disabled={isBusy(`rem-${m.id}`)}
                          onClick={() => removeFromClass(m)}
                          style={{ background:'var(--red-bg)', border:'1px solid var(--red-b)', color:'var(--red)', borderRadius:6, padding:'3px 10px', fontSize:10, fontWeight:700, cursor:'pointer' }}
                        >{isBusy(`rem-${m.id}`) ? '…' : '✕ REMOVER'}</button>
                      </div>
                    ))
                }
                <div style={{ display:'flex', gap:8, marginTop:12, alignItems:'center' }}>
                  <select
                    value={addClientVal}
                    onChange={e => setAddClientVal(e.target.value)}
                    className="input"
                    style={{ flex:1, fontSize:12, padding:'8px 10px' }}
                  >
                    <option value="">— adicionar cliente —</option>
                    {financialClients
                      .filter(fc => !(modal.allowed_members||[]).some(m => m.name.toLowerCase().trim() === fc.name.toLowerCase().trim()))
                      .map(fc => <option key={fc.id} value={fc.id}>{fc.name}</option>)
                    }
                  </select>
                  <button
                    disabled={!addClientVal || isBusy(`add-${modal.id}`)}
                    onClick={addToClass}
                    style={{ background:'var(--accent-bg)', border:'1px solid var(--accent)', color:'var(--accent)', borderRadius:8, padding:'8px 16px', fontSize:14, fontWeight:700, cursor:'pointer' }}
                  >{isBusy(`add-${modal.id}`) ? '…' : '+'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Nova sessão (clique numa célula vazia) */}
      {newSlot && (
        <div className="modal-overlay" onClick={() => setNewSlot(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-handle"/>
            <div className="modal-header">
              <div>
                <div className="modal-title">NOVA SESSÃO</div>
                <div style={{ fontFamily:'monospace', fontSize:'clamp(10px,2.8vw,12px)', color:'var(--muted)' }}>{DAYS[newSlot.day]}</div>
              </div>
              <button className="modal-close" onClick={() => setNewSlot(null)}>×</button>
            </div>

            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))', gap:8, marginBottom:10 }}>
              <div>
                <div className="modal-label">NOME</div>
                <input autoFocus className="input" placeholder="ex: PT - João" value={newForm.name} onChange={e=>setNewForm(f=>({...f,name:e.target.value}))} style={{ padding:'8px 10px' }}/>
              </div>
              <div>
                <div className="modal-label">HORA</div>
                <input className="input" type="time" value={newForm.time} onChange={e=>setNewForm(f=>({...f,time:e.target.value}))} style={{ padding:'8px 10px' }}/>
              </div>
              <div>
                <div className="modal-label">DURAÇÃO (min)</div>
                <input className="input" type="number" min="15" max="180" step="15" value={newForm.duration} onChange={e=>setNewForm(f=>({...f,duration:+e.target.value}))} style={{ padding:'8px 10px' }}/>
              </div>
              <div>
                <div className="modal-label">PROFESSOR</div>
                <select className="input" value={newForm.teacher_id} onChange={e=>setNewForm(f=>({...f,teacher_id:e.target.value}))} style={{ padding:'8px 10px' }}>
                  <option value="">— sem professor —</option>
                  {teachers.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
            </div>

            <div className="modal-label">COR</div>
            <div style={{ display:'flex', flexWrap:'wrap', gap:6, marginBottom:10 }}>
              {PALETTE.map(c=>(
                <div key={c} onClick={()=>setNewForm(f=>({...f,color:c}))} style={{ width:18, height:18, borderRadius:'50%', background:c, cursor:'pointer', border:newForm.color===c?'3px solid var(--text)':'3px solid transparent' }}/>
              ))}
            </div>

            <div className="modal-label">TIPO DE SESSÃO</div>
            <div style={{ display:'flex', gap:6, marginBottom:10, flexWrap:'wrap' }}>
              <button onClick={()=>setNewForm(f=>({...f,sporadic:true}))} style={{ flex:'1 1 140px', textAlign:'left', padding:'7px 9px', borderRadius:8, cursor:'pointer', fontSize:'clamp(9px,2.3vw,11px)', background:newForm.sporadic?'var(--accent-bg)':'var(--card2)', border:newForm.sporadic?'1px solid var(--accent)':'1px solid var(--border)' }}>
                <span style={{ fontWeight:700, color:newForm.sporadic?'var(--accent)':'var(--text)' }}>Esporádica</span>
                <span style={{ color:'var(--muted)' }}> · só esta semana</span>
              </button>
              <button onClick={()=>setNewForm(f=>({...f,sporadic:false}))} style={{ flex:'1 1 140px', textAlign:'left', padding:'7px 9px', borderRadius:8, cursor:'pointer', fontSize:'clamp(9px,2.3vw,11px)', background:!newForm.sporadic?'var(--accent-bg)':'var(--card2)', border:!newForm.sporadic?'1px solid var(--accent)':'1px solid var(--border)' }}>
                <span style={{ fontWeight:700, color:!newForm.sporadic?'var(--accent)':'var(--text)' }}>Permanente</span>
                <span style={{ color:'var(--muted)' }}> · repete sempre</span>
              </button>
            </div>

            <div className="modal-label">CLIENTES</div>
            <div style={{ display:'flex', flexWrap:'wrap', gap:4, marginBottom:6, minHeight:22 }}>
              {newForm.members.length === 0
                ? <span style={{ fontFamily:'monospace', fontSize:'clamp(10px,2.5vw,11px)', color:'var(--muted)' }}>Nenhum cliente selecionado</span>
                : newForm.members.map(m => (
                    <span key={m.id} style={{ display:'inline-flex', alignItems:'center', gap:4, background:`${newForm.color}22`, color:newForm.color, border:`1px solid ${newForm.color}55`, borderRadius:20, padding:'3px 10px', fontSize:'clamp(10px,2.5vw,11px)' }}>
                      ✓ {m.name}
                      <button onClick={()=>setNewForm(f=>({...f,members:f.members.filter(x=>x.id!==m.id)}))} style={{ background:'none', border:'none', color:newForm.color, cursor:'pointer', fontSize:12, lineHeight:1, padding:'0 2px' }}>✕</button>
                    </span>
                  ))
              }
            </div>
            <div style={{ display:'flex', gap:6, alignItems:'center', flexWrap:'wrap', marginBottom:12 }}>
              <select value={newAddClientVal} onChange={e=>setNewAddClientVal(e.target.value)} className="input" style={{ flex:'1 1 150px', minWidth:0, padding:'8px 10px' }}>
                <option value="">— adicionar cliente —</option>
                {financialClients.filter(fc=>!newForm.members.some(m=>m.id===fc.id)).map(fc=><option key={fc.id} value={fc.id}>{fc.name}</option>)}
              </select>
              <button onClick={addNewSlotMember} disabled={!newAddClientVal} style={{ background:'var(--accent-bg)', border:'1px solid var(--accent)', color:'var(--accent)', borderRadius:8, padding:'7px 14px', fontSize:13, fontWeight:700, cursor:'pointer' }}>+</button>
            </div>

            <div style={{ display:'flex', gap:8 }}>
              <button disabled={isBusy('create-slot')||!newForm.name.trim()} className="green-btn" onClick={()=>run('create-slot',createNewSlot)}>{isBusy('create-slot')?'…':'CRIAR'}</button>
              <button onClick={() => setNewSlot(null)} style={{ background:'none', border:'1px solid var(--border)', color:'var(--muted)', borderRadius:8, padding:'6px 14px', fontSize:11, cursor:'pointer' }}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmação ao arrastar uma aula permanente */}
      {moveChoice && (
        <div className="modal-overlay" onClick={() => setMoveChoice(null)}>
          <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth:360 }}>
            <div className="modal-handle"/>
            <div className="modal-title" style={{ marginBottom:12, fontSize:18 }}>MOVER AULA</div>
            <div style={{ fontSize:13, marginBottom:18, color:'var(--text)' }}>
              Mover <strong>{moveChoice.cls.name}</strong> para <strong>{DAYS[moveChoice.dayIdx]}</strong> às <strong>{moveChoice.time}</strong>?
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              <button onClick={()=>{ moveClass(moveChoice.cls, moveChoice.dayIdx, moveChoice.time, false); setMoveChoice(null); }} style={{ background:'var(--accent-bg)', border:'1px solid var(--accent)', color:'var(--accent)', borderRadius:10, padding:'10px 16px', fontSize:13, fontWeight:700, cursor:'pointer' }}>
                SÓ ESTA SEMANA
              </button>
              <button onClick={()=>{ moveClass(moveChoice.cls, moveChoice.dayIdx, moveChoice.time, true); setMoveChoice(null); }} className="green-btn">
                PARA SEMPRE
              </button>
              <button onClick={() => setMoveChoice(null)} style={{ background:'none', border:'1px solid var(--border)', color:'var(--muted)', borderRadius:8, padding:'8px 14px', fontSize:12, cursor:'pointer' }}>Cancelar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
