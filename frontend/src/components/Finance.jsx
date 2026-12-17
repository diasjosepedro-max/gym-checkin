import { useState, useEffect, useRef } from 'react';
import { Shield, AlertTriangle, Download, RotateCcw, Pencil, PartyPopper } from 'lucide-react';
import api from '../api';
import { toast, confirmDialog } from '../feedback';

const MONTHS = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
const fmt = v => !v && v!==0 ? '—' : v===0 ? '0 €' : (Math.round(v*10)/10)%1===0 ? Math.round(v)+' €' : (Math.round(v*10)/10).toFixed(1)+' €';
const pct = v => (Math.round((v||0)*10000)/100).toFixed(2)+'%';
const SOCIAS = ['Sara Mariz', 'Cristina Machado'];
const TAG = { PT:{bg:'#E6F1FB',c:'#185FA5'}, Pilates:{bg:'#E1F5EE',c:'#0F6E56'}, Grupo:{bg:'#FAEEDA',c:'#854F0B'} };
const getTag = t => TAG[t] || {bg:'var(--card2)',c:'var(--muted)'};

export default function Finance() {
  const [view, setView]       = useState('month');
  const [month, setMonth]     = useState(MONTHS[new Date().getMonth()]);
  const [tab, setTab]         = useState('clients');
  const [filter, setFilter]   = useState('all');

  const [clients, setClients]   = useState([]);
  const [values, setValues]     = useState([]);
  const [payments, setPayments] = useState([]);
  const [costs, setCosts]       = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [annualData, setAnnualData] = useState([]);
  const [loading, setLoading]   = useState(true);

  // Edit states
  const [editVal, setEditVal]         = useState(null);
  const [editForm, setEditForm]       = useState({});
  const [editSessVal, setEditSessVal] = useState({});
  const [editingName, setEditingName] = useState(null); // client id
  const [editNameVal, setEditNameVal] = useState('');
  const [editingInsurance, setEditingInsurance] = useState(null); // client id
  const [editInsuranceVal, setEditInsuranceVal] = useState({ month:'', year:'' });

  const [showInactive, setShowInactive] = useState(false);
  const [payingClientId, setPayingClientId] = useState(null); // cliente a confirmar quem recebeu

  // Novo cliente
  const [showNewClient, setShowNewClient] = useState(false);
  const [newClient, setNewClient] = useState({ name:'', type:'PT', sessions:'1x', standard_value:'', value_to_professor:'', professor_id:'', has_pack:false, has_insurance:false, has_invoice:false, insurance_month:MONTHS[new Date().getMonth()], insurance_year:new Date().getFullYear() });

  // Despesas
  const [newCost, setNewCost] = useState({ label:'', value:'', type:'regular', expense_date:'' });
  // Sessões
  const [tMonthTotals, setTMonthTotals] = useState([]);
  const [localSessions, setLocalSessions] = useState({});

  const [year, setYear] = useState(new Date().getFullYear());

  useEffect(() => { loadAll(); }, [month, year]);
  useEffect(() => { if(view==='annual') loadAnnual(); }, [view, year]);

  const hasLoadedRef = useRef(false);

  async function loadAll() {
    // Só mostra o ecrã de "A carregar" na primeira vez - nos recarregamentos
    // seguintes (ex: depois de gravar algo) mantém o conteúdo atual visível,
    // em vez de o substituir e perder a posição do scroll.
    if (!hasLoadedRef.current) setLoading(true);
    const [c,v,p,fc,t,tm] = await Promise.allSettled([
      api.get('/finance/clients'),
      api.get(`/finance/values?month=${month}&year=${year}`),
      api.get(`/finance/payments?month=${month}&year=${year}`),
      api.get(`/finance/costs?month=${month}&year=${year}`),
      api.get('/finance/teachers'),
      api.get(`/finance/teacher-month-totals?month=${month}&year=${year}`),
    ]);
    if (c.status==='fulfilled') setClients(c.value.data);
    if (v.status==='fulfilled') setValues(v.value.data);
    if (p.status==='fulfilled') setPayments(p.value.data);
    if (fc.status==='fulfilled') setCosts(fc.value.data);
    if (t.status==='fulfilled') setTeachers(t.value.data);
    if (tm.status==='fulfilled') {
      const tmData = tm.value.data;
      setTMonthTotals(Array.isArray(tmData) ? tmData : (tmData ? Object.values(tmData) : []));
      setLocalSessions({});
    }
    setLoading(false);
    hasLoadedRef.current = true;
  }

  async function loadAnnual() {
    try { const {data}=await api.get(`/finance/annual?year=${year}`); setAnnualData(data); }
    catch(e) { console.error(e); }
  }

  const getVal       = cid => values.find(v=>v.client_id===cid);
  const getValue     = cid => Number(getVal(cid)?.value||0);
  const getProfValue = cid => Number(getVal(cid)?.professor_value||0);
  const getHabValue  = cid => getValue(cid) - getProfValue(cid);
  const isPaid       = cid => payments.find(p=>p.client_id===cid)?.paid===true;
  const getDate      = cid => payments.find(p=>p.client_id===cid)?.payment_date||'';
  const getReceivedBy = cid => payments.find(p=>p.client_id===cid)?.received_by||null;
  const getMonthTotal = tid => tMonthTotals.find(t => t.teacher_id === tid) || { session_count: 0, is_expense: false };
  const getClientProfTotal = tid => withVal
    .filter(c => (getVal(c.id)?.monthly_professor_id || c.professor_id) === tid)
    .reduce((s,c) => s + getProfValue(c.id), 0);
  const getClientCount = tid => withVal
    .filter(c => (getVal(c.id)?.monthly_professor_id || c.professor_id) === tid).length;

  // Helper: constrói payload para PUT /finance/clients/:id
  const clientPayload = (c, overrides = {}) => ({
    name: c.name, type: c.type, sessions: c.sessions, active: c.active,
    has_pack: c.has_pack, has_insurance: c.has_insurance, has_invoice: c.has_invoice,
    professor_id: c.professor_id || null, standard_value: c.standard_value,
    value_to_professor: c.value_to_professor,
    insurance_month: c.insurance_month || null, insurance_year: c.insurance_year || null,
    ...overrides,
  });
  const updateClient = (c, overrides) => api.put(`/finance/clients/${c.id}`, clientPayload(c, overrides));

  // Estado do seguro: 'none' (sem seguro/sem data), 'ok', 'soon' (falta ~1 mês p/ completar o ano), 'expired' (já passou o ano)
  function insuranceStatus(c) {
    if (!c.has_insurance || !c.insurance_month || !c.insurance_year) return 'none';
    const mIdx = MONTHS.indexOf(c.insurance_month);
    if (mIdx < 0) return 'none';
    const paidAbs = Number(c.insurance_year)*12 + mIdx;
    const now = new Date();
    const diff = (now.getFullYear()*12 + now.getMonth()) - paidAbs;
    if (diff >= 12) return 'expired';
    if (diff === 11) return 'soon';
    return 'ok';
  }
  const INSURANCE_STYLE = {
    none:    { bg:'transparent', c:'var(--muted)', border:'1px dashed var(--border)' },
    ok:      { bg:'#E6F1FB', c:'#185FA5', border:'1px solid transparent' },
    soon:    { bg:'#FFF3E0', c:'#E65100', border:'1px solid #E65100' },
    expired: { bg:'var(--red-bg)', c:'var(--red)', border:'1px solid var(--red-b)' },
  };

  function openInsuranceEdit(c) {
    setEditingInsurance(c.id);
    setEditInsuranceVal({ month: c.insurance_month || MONTHS[new Date().getMonth()], year: c.insurance_year || new Date().getFullYear() });
  }
  async function saveInsurance(c) {
    await updateClient(c, { insurance_month: editInsuranceVal.month, insurance_year: Number(editInsuranceVal.year) });
    setEditingInsurance(null);
    await loadAll();
  }

  // Desfazer pagamento (optimistic). Marcar como pago passa a exigir escolher
  // quem recebeu (Sara/Cristina) - ver markPaid/payingClientId.
  async function toggle(client) {
    const was = isPaid(client.id);
    if (!was) { setPayingClientId(client.id); return; }
    setPayments(prev => prev.map(p => p.client_id === client.id ? {...p, paid:false, payment_date:'', received_by:null} : p));
    try {
      await api.post('/finance/payments',{client_id:client.id,month,year,paid:false,payment_date:'',received_by:null});
      await loadAll();
    } catch(e) { await loadAll(); }
  }

  // Marcar como pago, indicando quem recebeu fisicamente (Sara/Cristina)
  async function markPaid(client, receivedById) {
    const date = new Date().toLocaleDateString('pt-PT',{day:'2-digit',month:'2-digit',year:'numeric'});
    setPayments(prev => {
      const exists = prev.find(p => p.client_id === client.id);
      if (exists) return prev.map(p => p.client_id === client.id ? {...p, paid:true, payment_date:date, received_by:receivedById} : p);
      return [...prev, { client_id: client.id, paid:true, payment_date:date, received_by:receivedById }];
    });
    setPayingClientId(null);
    try {
      await api.post('/finance/payments',{client_id:client.id,month,year,paid:true,payment_date:date,received_by:receivedById});
      await loadAll();
    } catch(e) { await loadAll(); }
  }

  async function saveClientName(c) {
    if (!editNameVal.trim() || editNameVal.trim() === c.name) { setEditingName(null); return; }
    await updateClient(c, { name: editNameVal.trim() });
    setEditingName(null);
    await loadAll();
  }

  // Toggle fatura (has_invoice)
  async function toggleInvoice(c) {
    await updateClient(c, { has_invoice: !c.has_invoice });
    await loadAll();
  }

  // Ativar/desativar seguro num cliente já existente (ao ativar, abre logo o
  // seletor de mês/ano para indicar quando foi pago)
  async function toggleInsuranceFlag(c) {
    const turningOn = !c.has_insurance;
    if (turningOn) openInsuranceEdit(c);
    await updateClient(c, { has_insurance: turningOn, insurance_month: turningOn ? c.insurance_month : null, insurance_year: turningOn ? c.insurance_year : null });
    await loadAll();
  }

  // Guardar valor mensal com split
  async function saveValue(cid) {
    const f = editForm;
    await api.post('/finance/values',{
      client_id: cid, month, year,
      value: Number(f.value||0),
      professor_value: Number(f.professor_value||0),
      monthly_professor_id: f.monthly_professor_id||null,
      monthly_has_pack: f.monthly_has_pack,
      is_new_standard: f.is_new_standard||false,
    });
    const client = active.find(c => c.id === cid);
    if (client) await updateClient(client, { has_invoice: f.has_invoice || false });
    setEditVal(null); setEditForm({});
    await loadAll();
  }

  function openEdit(c) {
    const v = getVal(c.id);
    setEditVal(c.id);
    setEditForm({
      value: v?.value ?? c.standard_value ?? 0,
      professor_value: v?.professor_value ?? c.value_to_professor ?? 0,
      monthly_professor_id: v?.monthly_professor_id || c.professor_id || '',
      monthly_has_pack: v?.monthly_has_pack ?? c.has_pack ?? false,
      is_new_standard: false,
      has_invoice: c.has_invoice || false,
    });
  }

  // Copy previous month
  async function copyMonth() {
    if (!await confirmDialog(`Copiar valores do mês anterior para ${month}?`, { title:'Copiar mês' })) return;
    await api.post('/finance/values/copy-month',{month,year});
    await loadAll();
    toast('Valores copiados!');
  }

  async function resetMonth() {
    if (!await confirmDialog(`Limpar pagamentos de ${month}?`, { title:'Limpar mês', danger:true, confirmLabel:'Limpar' })) return;
    await api.delete('/finance/payments/reset',{data:{month,year}});
    await loadAll();
    toast('Pagamentos limpos.');
  }

  // Novo cliente financeiro
  async function deactivateClient(c) {
    if (!await confirmDialog(`Desativar "${c.name}"?\nO cliente não será copiado para o mês seguinte. Os meses até ${month} continuam a contar no relatório anual. Pode ser reativado a qualquer momento.`, { title:'Desativar cliente', danger:true, confirmLabel:'Desativar' })) return;
    try { await updateClient(c, { active: false, deactivated_month: month, deactivated_year: year }); await loadAll(); toast(`${c.name} desativado(a).`); }
    catch(e) { toast('Erro: ' + (e.response?.data?.error || e.message), 'error'); }
  }

  async function reactivateClient(c) {
    try { await updateClient(c, { active: true }); await loadAll(); toast(`${c.name} reativado(a)!`); }
    catch(e) { toast('Erro: ' + (e.response?.data?.error || e.message), 'error'); }
  }

  async function addClient() {
    if (!newClient.name.trim()) return;
    try {
      const { data: client } = await api.post('/finance/clients', {
        name: newClient.name.trim(),
        type: newClient.type,
        sessions: newClient.sessions,
        standard_value: Number(newClient.standard_value) || 0,
        value_to_professor: Number(newClient.value_to_professor) || 0,
        professor_id: newClient.professor_id || null,
        has_pack: newClient.has_pack,
        has_insurance: newClient.has_insurance,
        insurance_month: newClient.has_insurance ? newClient.insurance_month : null,
        insurance_year: newClient.has_insurance ? newClient.insurance_year : null,
      });
      await api.post('/finance/values', {
        client_id: client.id,
        month, year,
        value: Number(newClient.standard_value) || 0,
        professor_value: Number(newClient.value_to_professor) || 0,
        monthly_professor_id: newClient.professor_id || null,
        monthly_has_pack: newClient.has_pack,
        is_new_standard: false,
      });
      setNewClient({ name:'', type:'PT', sessions:'1x', standard_value:'', value_to_professor:'', professor_id:'', has_pack:false, has_insurance:false, has_invoice:false, insurance_month:MONTHS[new Date().getMonth()], insurance_year:new Date().getFullYear() });
      setShowNewClient(false);
      await loadAll();
      toast('Cliente criado!');
    } catch(e) {
      toast('Erro ao guardar: ' + (e.response?.data?.error || e.message), 'error');
    }
  }

  // Despesas
  async function addCost() {
    if (!newCost.label.trim()||!newCost.value) return;
    await api.post('/finance/costs',{month,year,label:newCost.label,value:Number(newCost.value),type:newCost.type,expense_date:newCost.expense_date||null});
    setNewCost({label:'',value:'',type:'regular',expense_date:''});
    await loadAll();
    toast('Despesa adicionada!');
  }

  async function saveMonthTotal(teacher_id, session_count, is_expense) {
    setTMonthTotals(prev => {
      const exists = prev.find(t => t.teacher_id === teacher_id);
      if (exists) return prev.map(t => t.teacher_id === teacher_id ? {...t, session_count, is_expense} : t);
      return [...prev, { teacher_id, session_count, is_expense }];
    });
    try {
      await api.post('/finance/teacher-month-totals', { teacher_id, month, year, session_count, is_expense });
      await loadAll();
    } catch(e) {
      await loadAll();
      toast('Erro ao guardar: ' + (e.response?.data?.error || e.message), 'error');
    }
  }
  async function saveSessionValue(tid,val) {
    await api.put(`/finance/teachers/${tid}/session-value`,{value_per_session:Number(val)});
    setEditSessVal({}); await loadAll();
  }

  // Excel — carregado só quando se exporta (biblioteca grande, não vale a pena
  // ir no carregamento inicial da app para quem nunca clica em exportar)
  async function exportExcel() {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const rows = clients.filter(c=>c.active&&getValue(c.id)>0).map(c=>({
      Cliente:c.name, Tipo:c.type, Pack:c.has_pack?'Sim':'Não', Seguro:c.has_insurance?'Sim':'Não',
      'Seguro Pago Em':c.has_insurance&&c.insurance_month?`${c.insurance_month} ${c.insurance_year}`:'',
      'Valor Total':getValue(c.id), 'Valor Habitus':getHabValue(c.id), 'Valor Professor':getProfValue(c.id),
      Pago:isPaid(c.id)?'Sim':'Não', Data:getDate(c.id),
    }));
    XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(rows),`${month} ${year}`);
    if (annualData.length) XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(annualData.map(r=>({Mês:r.month,Previsto:r.previsto,Recebido:r.recebido,Custos:r.custos,Lucro:r.lucro,'Sara Mariz':r.sara_valor??'','Cristina Machado':r.cristina_valor??''}))),`Anual ${year}`);
    XLSX.writeFile(wb,`habitus_${month}_${year}.xlsx`);
  }

  // Cálculos
  const active     = clients.filter(c=>c.active);
  const inactive   = clients.filter(c=>!c.active);
  const withVal    = active.filter(c=>getValue(c.id)>0);
  const total      = withVal.reduce((s,c)=>s+getValue(c.id),0);
  const received   = withVal.filter(c=>isPaid(c.id)).reduce((s,c)=>s+getValue(c.id),0);
  const perc       = total>0?Math.round(received/total*100):0;
  const regularCosts  = costs.filter(c=>c.type==='regular');
  const sporadicCosts = costs.filter(c=>c.type==='sporadic');
  const fcTotal    = costs.reduce((s,c)=>s+Number(c.value),0);
  // Custo dos professores = sessões × valor/sessão
  const tcTotal    = teachers.reduce((s,t)=>{ const mt=getMonthTotal(t.id); return s+(mt.is_expense?mt.session_count*Number(t.value_per_session||0):0); },0);
  // + valor prof por cliente (se definido)
  const withInvoice    = withVal.filter(c=>c.has_invoice);
  const clientProfTotal = withVal.reduce((s,c)=>s+getProfValue(c.id),0);
  const ivaTotal       = withInvoice.reduce((s,c)=>s+getValue(c.id)*0.23,0);
  const totalCosts     = fcTotal + tcTotal;
  const profit         = received - totalCosts - clientProfTotal - ivaTotal;
  const projected      = total - totalCosts - clientProfTotal - ivaTotal;

  // ── DIVISÃO DE LUCROS (sócias) ─────────────────────────────────────
  // Despesas fixas = todos os custos - o que é pago à Sara e à Cristina
  // (esse valor passa a ser repartido 50/50 entre as duas como despesa fixa delas).
  // O IVA não entra aqui — é um imposto, não uma despesa do negócio a repartir.
  // O que sobra do total recebido depois disso é o lucro, dividido entre as duas
  // na proporção da sua contribuição (valor pago a cada uma / total recebido).
  const custosTotais   = totalCosts + clientProfTotal;
  const [sara, cristina] = SOCIAS.map(name => teachers.find(t => t.name.trim().toLowerCase() === name.toLowerCase()));
  const saraPayout     = sara ? getClientProfTotal(sara.id) : 0;
  const cristinaPayout = cristina ? getClientProfTotal(cristina.id) : 0;
  const saraClients     = sara ? getClientCount(sara.id) : 0;
  const cristinaClients = cristina ? getClientCount(cristina.id) : 0;
  const despesasFixasRestantes = custosTotais - saraPayout - cristinaPayout;
  const lucroSocias    = received - saraPayout - cristinaPayout;
  const saraPct        = received > 0 ? saraPayout/received : 0;
  const cristinaPct    = received > 0 ? cristinaPayout/received : 0;
  // A divisão do lucro é sempre 50/50 entre as duas sócias (a contribuição de
  // cada uma, acima, é só informativa - não determina a quota do lucro).
  const saraQuota      = 0.5;
  const cristinaQuota  = 0.5;
  const saraValor      = lucroSocias * saraQuota;
  const cristinaValor  = lucroSocias * cristinaQuota;

  // Mesmas contas, mas usando o total previsto em vez do já recebido
  // (projeção: "se tudo for pago este mês").
  const lucroSociasPrev   = total - saraPayout - cristinaPayout;
  const saraPctPrev       = total > 0 ? saraPayout/total : 0;
  const cristinaPctPrev   = total > 0 ? cristinaPayout/total : 0;
  const saraQuotaPrev     = 0.5;
  const cristinaQuotaPrev = 0.5;
  const saraValorPrev     = lucroSociasPrev * saraQuotaPrev;
  const cristinaValorPrev = lucroSociasPrev * cristinaQuotaPrev;

  // ── QUEM RECEBEU O QUÊ (reconciliação de caixa entre sócias) ────────
  const paidClients = withVal.filter(c => isPaid(c.id));
  const saraRecebidoList     = sara ? paidClients.filter(c => getReceivedBy(c.id) === sara.id) : [];
  const cristinaRecebidoList = cristina ? paidClients.filter(c => getReceivedBy(c.id) === cristina.id) : [];
  const semIndicacaoList     = paidClients.filter(c => {
    const r = getReceivedBy(c.id);
    return r !== sara?.id && r !== cristina?.id;
  });
  const saraRecebidoTotal     = saraRecebidoList.reduce((s,c) => s+getValue(c.id), 0);
  const cristinaRecebidoTotal = cristinaRecebidoList.reduce((s,c) => s+getValue(c.id), 0);
  // A Sara paga a despesa fixa a 100% (não a dividir fisicamente) - por isso a
  // Cristina tem sempre de lhe devolver a parte dela (50% da despesa), além de
  // acertarem o salário+lucro contra o que cada uma já recebeu dos clientes.
  // Tudo isto resulta numa única transferência, numa única direção (o que falta
  // a uma é sempre exatamente o que sobra à outra).
  const saraDireito    = saraPayout + saraValor;          // salário + lucro, sem despesa
  const cristinaDireito = cristinaPayout + cristinaValor;
  const despesaReembolsoCristina = despesasFixasRestantes * 0.5; // Cristina deve isto à Sara
  const transferSaraParaCristina = (saraRecebidoTotal - saraDireito) - despesaReembolsoCristina;

  let tableClients = active;
  if (filter==='paid')   tableClients = tableClients.filter(c=>isPaid(c.id));
  if (filter==='unpaid') tableClients = tableClients.filter(c=>!isPaid(c.id));

  // Avisos: pagamentos em falta e seguros a renovar/vencidos
  const unpaidAlerts    = withVal.filter(c=>!isPaid(c.id));
  const insuranceAlerts = active.filter(c=>['soon','expired'].includes(insuranceStatus(c)));
  const totalAlerts     = unpaidAlerts.length + insuranceAlerts.length;

  const s = {
    card:  {background:'var(--card2)',borderRadius:8,padding:'clamp(9px,2.5vw,12px) clamp(10px,3vw,14px)',border:'1px solid var(--border)'},
    panel: {background:'var(--card)',border:'1px solid var(--border)',borderRadius:10,overflow:'hidden'},
    pHdr:  {background:'var(--card2)',padding:'8px 12px',fontSize:10,fontWeight:500,letterSpacing:2,textTransform:'uppercase',color:'var(--muted)',borderBottom:'1px solid var(--border)'},
    crow:  {display:'flex',justifyContent:'space-between',alignItems:'center',padding:'7px 12px',borderBottom:'1px solid var(--border)',fontSize:12},
  };

  if (loading) return <div style={{textAlign:'center',padding:40,fontFamily:'monospace',fontSize:12,color:'var(--muted)'}}>A carregar...</div>;

  return (
    <div>
      <div className="sec-title">
        <span>FINANCEIRO</span>
        <button onClick={exportExcel} style={{display:'inline-flex',alignItems:'center',gap:5,fontFamily:'Barlow Condensed,sans-serif',fontWeight:700,letterSpacing:1,textTransform:'uppercase',background:'var(--text)',color:'#fff',padding:'5px 14px',borderRadius:8,fontSize:11,border:'none',cursor:'pointer'}}><Download size={13}/> Excel</button>
      </div>

      {/* View toggle + ano */}
      <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:20,flexWrap:'wrap'}}>
        <div style={{display:'flex',border:'1px solid var(--border)',borderRadius:8,overflow:'hidden',maxWidth:300,flex:'1 1 220px'}}>
          {[['month','Mensal'],['annual','Evolução Anual']].map(([v,l])=>(
            <button key={v} onClick={()=>setView(v)} style={{flex:1,padding:'8px',fontSize:11,fontWeight:500,letterSpacing:1,textTransform:'uppercase',cursor:'pointer',background:view===v?'var(--accent-bg)':'var(--card)',color:view===v?'var(--accent)':'var(--muted)',border:'none',borderRight:'1px solid var(--border)'}}>{l}</button>
          ))}
        </div>
        <div style={{display:'flex',alignItems:'center',gap:4}}>
          <button onClick={()=>setYear(y=>y-1)} title="Ano anterior" style={{background:'var(--card)',border:'1px solid var(--border)',borderRadius:8,color:'var(--text)',width:30,height:30,display:'flex',alignItems:'center',justifyContent:'center',fontSize:14,cursor:'pointer'}}>‹</button>
          <span style={{fontFamily:'Space Mono,monospace',fontWeight:700,fontSize:13,minWidth:42,textAlign:'center'}}>{year}</span>
          <button onClick={()=>setYear(y=>y+1)} title="Ano seguinte" style={{background:'var(--card)',border:'1px solid var(--border)',borderRadius:8,color:'var(--text)',width:30,height:30,display:'flex',alignItems:'center',justifyContent:'center',fontSize:14,cursor:'pointer'}}>›</button>
        </div>
      </div>

      {/* ── ANUAL ─────────────────────────────────────── */}
      {view==='annual' && (
        <div style={{display:'flex',flexDirection:'column',gap:8}}>
          {annualData.map(r=>(
            <div key={r.month} className="cls-row" style={{padding:'12px 16px',marginBottom:0,background:r.month===month?'var(--accent-bg)':undefined,borderLeft:r.month===month?'3px solid var(--accent)':'3px solid transparent'}}>
              <div style={{fontWeight:r.month===month?700:600,fontSize:14,marginBottom:8}}>{r.month}</div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(80px,1fr))',gap:8}}>
                <div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Previsto</div><div style={{fontSize:13,color:'var(--muted)'}}>{fmt(r.previsto)}</div></div>
                <div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Recebido</div><div style={{fontSize:13,color:'var(--green)'}}>{fmt(r.recebido)}</div></div>
                <div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Custos</div><div style={{fontSize:13,color:'var(--red)'}}>{fmt(r.custos)}</div></div>
                <div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Lucro</div><div style={{fontSize:13,fontWeight:600,color:r.lucro>=0?'var(--green)':'var(--red)'}}>{fmt(r.lucro)}</div></div>
                {r.sara_valor!=null&&<div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Sara</div><div style={{fontSize:13,fontWeight:600,color:'var(--accent)'}}>{fmt(r.sara_valor)}</div></div>}
                {r.cristina_valor!=null&&<div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Cristina</div><div style={{fontSize:13,fontWeight:600,color:'var(--accent)'}}>{fmt(r.cristina_valor)}</div></div>}
              </div>
            </div>
          ))}
          {annualData.length>0&&(()=>{
            const tot=annualData.reduce((a,r)=>({previsto:a.previsto+r.previsto,recebido:a.recebido+r.recebido,custos:a.custos+r.custos,lucro:a.lucro+r.lucro,sara:a.sara+(r.sara_valor||0),cristina:a.cristina+(r.cristina_valor||0)}),{previsto:0,recebido:0,custos:0,lucro:0,sara:0,cristina:0});
            const temSocias = annualData.some(r=>r.sara_valor!=null);
            return (
              <div className="cls-row" style={{padding:'12px 16px',marginBottom:0,background:'var(--card2)',borderTop:'2px solid var(--border2)'}}>
                <div style={{fontWeight:700,fontSize:14,marginBottom:8}}>TOTAL</div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(80px,1fr))',gap:8}}>
                  <div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Previsto</div><div style={{fontSize:13,fontWeight:700,color:'var(--muted)'}}>{fmt(tot.previsto)}</div></div>
                  <div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Recebido</div><div style={{fontSize:13,fontWeight:700,color:'var(--green)'}}>{fmt(tot.recebido)}</div></div>
                  <div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Custos</div><div style={{fontSize:13,fontWeight:700,color:'var(--red)'}}>{fmt(tot.custos)}</div></div>
                  <div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Lucro</div><div style={{fontSize:13,fontWeight:700,color:tot.lucro>=0?'var(--green)':'var(--red)'}}>{fmt(tot.lucro)}</div></div>
                  {temSocias&&<div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Sara</div><div style={{fontSize:13,fontWeight:700,color:'var(--accent)'}}>{fmt(tot.sara)}</div></div>}
                  {temSocias&&<div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Cristina</div><div style={{fontSize:13,fontWeight:700,color:'var(--accent)'}}>{fmt(tot.cristina)}</div></div>}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ── MENSAL ────────────────────────────────────── */}
      {view==='month' && (<>

        {/* Cards */}
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))',gap:8,marginBottom:12}}>
          {[['Previsto',fmt(total),'var(--text)'],['Recebido',fmt(received),'var(--green)'],['Por receber',fmt(total-received),'var(--red)'],['% Cobrado',perc+'%','var(--muted)']].map(([l,v,c])=>(
            <div key={l} style={s.card}><div style={{fontSize:'clamp(16px,4.5vw,22px)',fontWeight:500,color:c}}>{v}</div><div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1,marginTop:2}}>{l}</div></div>
          ))}
        </div>

        {/* Progress */}
        <div style={{background:'var(--border)',borderRadius:4,height:4,marginBottom:20,overflow:'hidden'}}>
          <div style={{height:'100%',width:`${perc}%`,background:'var(--accent)',borderRadius:4,transition:'width .4s'}}/>
        </div>

        {/* Painéis */}
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(230px,1fr))',gap:10,marginBottom:20}}>
          <div style={s.panel}>
            <div style={s.pHdr}>Despesas</div>
            <div style={s.crow}><span style={{color:'var(--muted)'}}>Regulares</span><span>{fmt(regularCosts.reduce((s,c)=>s+Number(c.value),0))}</span></div>
            <div style={s.crow}><span style={{color:'var(--muted)'}}>Esporádicas</span><span>{fmt(sporadicCosts.reduce((s,c)=>s+Number(c.value),0))}</span></div>
            <div style={s.crow}><span style={{color:'var(--muted)'}}>Prof. clientes</span><span>{fmt(clientProfTotal)}</span></div>
            <div style={s.crow}><span style={{color:'var(--muted)'}}>IVA (23%)</span><span>{fmt(ivaTotal)}</span></div>
            <div style={{...s.crow,fontWeight:500}}><span style={{color:'var(--muted)'}}>Total</span><span style={{color:'var(--red)'}}>{fmt(fcTotal+clientProfTotal+ivaTotal)}</span></div>
          </div>
          <div style={s.panel}>
            <div style={s.pHdr}>Professores</div>
            {teachers.map(t=>{
              const mt=getMonthTotal(t.id); const vps=Number(t.value_per_session||0);
              const sessTotal=mt.is_expense?mt.session_count*vps:0; const cliTotal=getClientProfTotal(t.id);
              return(
                <div key={t.id} style={s.crow}>
                  <span style={{color:'var(--muted)'}}>{t.name}</span>
                  <div style={{textAlign:'right'}}>
                    {cliTotal>0&&<div style={{fontSize:10,color:'var(--muted)'}}>clientes {fmt(cliTotal)}</div>}
                    {sessTotal>0&&<div style={{fontSize:10,color:'var(--muted)'}}>{mt.session_count} sess. {fmt(sessTotal)}</div>}
                    <b>{fmt(sessTotal+cliTotal)}</b>
                  </div>
                </div>
              );
            })}
            <div style={{...s.crow,fontWeight:500}}><span style={{color:'var(--muted)'}}>Total</span><span style={{color:'var(--red)'}}>{fmt(tcTotal+clientProfTotal)}</span></div>
          </div>
          <div style={s.panel}>
            <div style={s.pHdr}>Resultado</div>
            <div style={s.crow}><span style={{color:'var(--muted)'}}>Receita recebida</span><span>{fmt(received)}</span></div>
            <div style={s.crow}><span style={{color:'var(--muted)'}}>Total custos</span><span style={{color:'var(--red)'}}>− {fmt(totalCosts+clientProfTotal+ivaTotal)}</span></div>
            <div style={{padding:'clamp(10px,3vw,14px) 12px',background:'var(--card2)',borderBottom:'1px solid var(--border)'}}>
              <div style={{fontSize:10,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1.5,marginBottom:4}}>Lucro líquido atual</div>
              <div style={{fontSize:'clamp(22px,7vw,32px)',fontWeight:500,color:profit>=0?'var(--green)':'var(--red)'}}>{fmt(profit)}</div>
            </div>
            <div style={s.crow}><span style={{fontSize:11,color:'var(--muted)'}}>Projeção mês completo</span><span style={{fontSize:12,color:'var(--muted)'}}>{fmt(projected)}</span></div>
          </div>
        </div>

        {/* Divisão de Lucros (sócias) */}
        <div className="cls-row" style={{marginBottom:20}}>
          <div className="card-title" style={{marginBottom:12}}>DIVISÃO DE LUCROS — SÓCIAS</div>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:10,marginBottom:14,paddingBottom:14,borderBottom:'1px solid var(--border)'}}>
            <div>
              <div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Despesas fixas a dividir</div>
              <div style={{fontSize:15,fontWeight:600,color:'var(--red)'}}>{fmt(despesasFixasRestantes)}</div>
              <div style={{fontSize:10,color:'var(--muted)',marginTop:2}}>Todos os custos − pago à Sara − pago à Cristina</div>
            </div>
            <div>
              <div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Lucro a dividir</div>
              <div style={{fontSize:'clamp(18px,5vw,22px)',fontWeight:700,color:lucroSocias>=0?'var(--green)':'var(--red)'}}>{fmt(lucroSocias)}</div>
              <div style={{fontSize:10,color:'var(--muted)',marginTop:2}}>Total recebido − pago à Sara − pago à Cristina</div>
            </div>
          </div>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))',gap:12}}>
            {[['Sara Mariz',sara,saraPayout,saraPct,saraQuota,saraValor,saraValorPrev,saraClients],['Cristina Machado',cristina,cristinaPayout,cristinaPct,cristinaQuota,cristinaValor,cristinaValorPrev,cristinaClients]].map(([name,t,payout,rawPct,quota,valor,valorPrev,nClients])=>(
              <div key={name} style={{background:'var(--card2)',border:'1px solid var(--border)',borderRadius:10,padding:'12px 14px'}}>
                <div style={{fontWeight:700,fontSize:14,marginBottom:8}}>
                  {name} <span style={{fontWeight:500,color:'var(--muted)',fontSize:12}}>({nClients} aluno{nClients!==1?'s':''})</span>
                  {!t&&<span style={{color:'var(--red)',fontSize:9,fontWeight:500,marginLeft:6}}>(sem professora com este nome)</span>}
                </div>
                <div style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'var(--muted)',marginBottom:3}}>
                  <span>Despesa fixa atribuída (50%)</span><span style={{color:'var(--red)',fontWeight:600}}>{fmt(despesasFixasRestantes*0.5)}</span>
                </div>
                <div style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'var(--muted)',marginBottom:3}}>
                  <span>Salário (pago a ela este mês)</span><span style={{color:'var(--green)',fontWeight:600}}>{fmt(payout)}</span>
                </div>
                <div style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'var(--muted)',marginBottom:3}}>
                  <span>Contribuição (pago / total recebido)</span><span>{pct(rawPct)}</span>
                </div>
                <div style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'var(--muted)',marginBottom:8}}>
                  <span>Quota do lucro</span><span>{pct(quota)}</span>
                </div>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',paddingTop:8,borderTop:'1px dashed var(--border2)',marginBottom:8}}>
                  <div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Divisão de lucros</div>
                  <span style={{fontSize:15,fontWeight:700,color:'var(--green)'}}>{fmt(valor)}</span>
                </div>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',paddingTop:8,borderTop:'2px solid var(--border2)'}}>
                  <div style={{fontSize:9,color:'var(--muted)',textTransform:'uppercase',letterSpacing:1}}>Total a receber no mês</div>
                  <span style={{fontSize:'clamp(18px,5vw,22px)',fontWeight:700,color:(payout+valor-despesasFixasRestantes*0.5)>=0?'var(--green)':'var(--red)'}}>{fmt(payout+valor-despesasFixasRestantes*0.5)}</span>
                </div>
                <div style={{fontSize:9,color:'var(--muted)',marginTop:3}}>Salário {fmt(payout)} + Lucro {fmt(valor)} − Despesa fixa {fmt(despesasFixasRestantes*0.5)}</div>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',marginTop:6}}>
                  <div style={{fontSize:9,color:'var(--muted)'}}>Previsto (se tudo for pago)</div>
                  <span style={{fontSize:12,fontWeight:600,color:'var(--accent)'}}>{fmt(payout+valorPrev-despesasFixasRestantes*0.5)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Quem Recebeu O Quê */}
        <div className="cls-row" style={{marginBottom:20}}>
          <div className="card-title" style={{marginBottom:12}}>QUEM RECEBEU O QUÊ</div>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12,marginBottom:14}}>
            {[['Sara Mariz',sara,saraRecebidoList,saraRecebidoTotal],['Cristina Machado',cristina,cristinaRecebidoList,cristinaRecebidoTotal]].map(([name,t,list,totalRecebido])=>(
              <div key={name} style={{background:'var(--card2)',border:'1px solid var(--border)',borderRadius:10,padding:'12px 14px'}}>
                <div style={{fontWeight:700,fontSize:14,marginBottom:8}}>{name}</div>
                {list.length===0
                  ? <div style={{fontSize:11,color:'var(--muted)',fontStyle:'italic',marginBottom:8}}>Ainda não recebeu nenhum pagamento este mês.</div>
                  : list.map(c=>(
                      <div key={c.id} style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'var(--muted)',marginBottom:3}}>
                        <span>{c.name}</span><span style={{color:'var(--green)',fontWeight:500}}>{fmt(getValue(c.id))}</span>
                      </div>
                    ))
                }
                <div style={{display:'flex',justifyContent:'space-between',paddingTop:8,marginTop:8,borderTop:'1px dashed var(--border2)'}}>
                  <span style={{fontSize:11,fontWeight:600}}>Total recebido</span>
                  <span style={{fontSize:14,fontWeight:700,color:'var(--green)'}}>{fmt(totalRecebido)}</span>
                </div>
              </div>
            ))}
          </div>

          {semIndicacaoList.length>0 && (
            <div style={{display:'flex',alignItems:'flex-start',gap:6,fontSize:11,color:'var(--muted)',marginBottom:14,padding:'8px 12px',background:'var(--card2)',borderRadius:8}}>
              <AlertTriangle size={13} style={{flexShrink:0,marginTop:1}}/>
              <span>{semIndicacaoList.length} pagamento{semIndicacaoList.length!==1?'s':''} sem indicação de quem recebeu ({semIndicacaoList.map(c=>c.name).join(', ')}) — não entra{semIndicacaoList.length!==1?'m':''} na reconciliação abaixo.</span>
            </div>
          )}

          <div style={{paddingTop:14,borderTop:'1px solid var(--border)'}}>
            <div className="input-label" style={{marginBottom:10}}>ACERTO DE CONTAS ENTRE SÓCIAS</div>

            <div style={{fontSize:11,marginBottom:14}}>
              <div style={{display:'flex',justifyContent:'space-between',padding:'3px 0'}}><span style={{color:'var(--muted)'}}>Sara recebeu dos clientes</span><span style={{color:'var(--green)',fontWeight:600}}>{fmt(saraRecebidoTotal)}</span></div>
              <div style={{display:'flex',justifyContent:'space-between',padding:'3px 0'}}><span style={{color:'var(--muted)'}}>Cristina recebeu dos clientes</span><span style={{color:'var(--green)',fontWeight:600}}>{fmt(cristinaRecebidoTotal)}</span></div>
              <div style={{display:'flex',justifyContent:'space-between',padding:'3px 0',marginTop:6}}><span style={{color:'var(--muted)'}}>Direito da Sara (salário + lucro)</span><span style={{color:'var(--red)',fontWeight:600}}>−{fmt(saraDireito)}</span></div>
              <div style={{display:'flex',justifyContent:'space-between',padding:'3px 0'}}><span style={{color:'var(--muted)'}}>Direito da Cristina (salário + lucro)</span><span style={{color:'var(--red)',fontWeight:600}}>−{fmt(cristinaDireito)}</span></div>
              <div style={{display:'flex',justifyContent:'space-between',padding:'3px 0',marginTop:6}}><span style={{color:'var(--muted)'}}>Despesa fixa total (a Sara paga 100%, mas só lhe cabem 50%)</span><span style={{fontWeight:600}}>{fmt(despesasFixasRestantes)}</span></div>
              <div style={{display:'flex',justifyContent:'space-between',padding:'3px 0'}}><span style={{color:'var(--muted)'}}>→ Cristina deve esses 50% à Sara</span><span style={{color:'var(--accent)',fontWeight:600}}>{fmt(despesaReembolsoCristina)}</span></div>
            </div>

            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'10px 14px',background:'var(--card2)',borderRadius:8}}>
              {Math.abs(transferSaraParaCristina)<0.01
                ? <span style={{color:'var(--muted)',fontSize:13}}>Contas certas — ninguém tem de transferir nada.</span>
                : transferSaraParaCristina>0
                  ? <span style={{fontSize:13}}><strong>Sara</strong> transfere <strong style={{color:'var(--accent)'}}>{fmt(transferSaraParaCristina)}</strong> à <strong>Cristina</strong></span>
                  : <span style={{fontSize:13}}><strong>Cristina</strong> transfere <strong style={{color:'var(--accent)'}}>{fmt(Math.abs(transferSaraParaCristina))}</strong> à <strong>Sara</strong></span>
              }
            </div>
            <div style={{fontSize:10,color:'var(--muted)',marginTop:8}}>Resultado = (o que cada uma recebeu dos clientes − o que lhe cabe de salário/lucro) ajustado pelo facto de a Sara pagar a despesa fixa toda. Uma só transferência, numa só direção.</div>
          </div>
        </div>

        {/* Meses */}
        <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:16,flexWrap:'wrap'}}>
          <div style={{display:'flex',gap:6,flexWrap:'wrap',flex:1}}>
            {MONTHS.map(m=>(
              <button key={m} onClick={()=>setMonth(m)} style={{background:m===month?'var(--accent-bg)':'var(--card)',border:m===month?'1px solid var(--accent)':'1px solid var(--border)',color:m===month?'var(--accent)':'var(--muted)',fontSize:11,padding:'4px 11px',borderRadius:20,cursor:'pointer',fontWeight:m===month?700:400}}>{m}</button>
            ))}
          </div>
          <button onClick={copyMonth} style={{display:'inline-flex',alignItems:'center',gap:5,background:'var(--accent-bg)',border:'1px solid var(--accent)',color:'var(--accent)',fontSize:11,padding:'4px 11px',borderRadius:16,cursor:'pointer',fontWeight:600}}><RotateCcw size={12}/> Copiar mês anterior</button>
          <button onClick={resetMonth} style={{background:'none',border:'1px solid var(--border)',color:'var(--muted)',fontSize:11,padding:'4px 11px',borderRadius:16,cursor:'pointer'}}>Limpar mês</button>
        </div>

        {/* Tabs */}
        <div style={{display:'flex',border:'1px solid var(--border)',borderRadius:8,overflow:'hidden',marginBottom:16}}>
          {[['clients','Clientes'],['expenses','Despesas'],['teachers','Professores'],['alerts','Avisos']].map(([v,l])=>(
            <button key={v} onClick={()=>setTab(v)} style={{flex:1,padding:'8px',textAlign:'center',fontSize:11,fontWeight:500,letterSpacing:1,textTransform:'uppercase',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:6,background:tab===v?'var(--card2)':'var(--card)',color:tab===v?'var(--text)':'var(--muted)',border:'none',borderRight:'1px solid var(--border)'}}>
              {l}
              {v==='clients'&&<span style={{background:'var(--accent-bg)',color:'var(--accent)',borderRadius:10,fontSize:10,fontWeight:700,padding:'1px 6px',lineHeight:1.4}}>{active.length}</span>}
              {v==='alerts'&&totalAlerts>0&&<span style={{background:'var(--red)',color:'#fff',borderRadius:10,fontSize:10,fontWeight:700,padding:'1px 6px',lineHeight:1.4}}>{totalAlerts}</span>}
            </button>
          ))}
        </div>

        {/* ── CLIENTES ──────────────────────────────── */}
        {tab==='clients' && (<>

          {/* Botão + formulário novo cliente */}
          <div style={{marginBottom:14}}>
            {!showNewClient
              ? <button onClick={()=>setShowNewClient(true)} style={{background:'var(--accent-bg)',border:'1px solid var(--accent)',color:'var(--accent)',fontSize:11,fontWeight:700,padding:'6px 14px',borderRadius:8,cursor:'pointer',letterSpacing:1}}>+ NOVO CLIENTE</button>
              : (
                <div className="card" style={{marginBottom:0}}>
                  <div className="card-title">NOVO CLIENTE</div>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:10,marginBottom:10}}>
                    <div>
                      <div className="input-label">NOME</div>
                      <input className="input" placeholder="Nome completo" value={newClient.name} onChange={e=>setNewClient(f=>({...f,name:e.target.value}))}/>
                    </div>
                    <div>
                      <div className="input-label">TIPO</div>
                      <select className="input" value={newClient.type} onChange={e=>setNewClient(f=>({...f,type:e.target.value}))}>
                        <option>PT</option><option>Pilates</option><option>Grupo</option><option>Outro</option>
                      </select>
                    </div>
                    <div>
                      <div className="input-label">SESSÕES</div>
                      <select className="input" value={newClient.sessions} onChange={e=>setNewClient(f=>({...f,sessions:e.target.value}))}>
                        <option value="1x">1x/semana</option>
                        <option value="2x">2x/semana</option>
                        <option value="3x">3x/semana</option>
                        <option value="grupo">Grupo</option>
                      </select>
                    </div>
                  </div>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:10,marginBottom:10}}>
                    <div>
                      <div className="input-label">VALOR STANDARD (€/mês)</div>
                      <input className="input" type="number" placeholder="0" value={newClient.standard_value} onChange={e=>setNewClient(f=>({...f,standard_value:e.target.value}))}/>
                    </div>
                    <div>
                      <div className="input-label">VALOR PROFESSOR (€/mês)</div>
                      <input className="input" type="number" placeholder="0" value={newClient.value_to_professor} onChange={e=>setNewClient(f=>({...f,value_to_professor:e.target.value}))}/>
                    </div>
                    <div>
                      <div className="input-label">PROFESSOR</div>
                      <select className="input" value={newClient.professor_id} onChange={e=>setNewClient(f=>({...f,professor_id:e.target.value}))}>
                        <option value="">— nenhum —</option>
                        {teachers.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </div>
                  </div>
                  {(newClient.standard_value||newClient.value_to_professor) ? (
                    <div style={{background:'var(--accent-bg)',border:'1px solid var(--accent)',borderRadius:8,padding:'8px 12px',marginBottom:10,fontSize:12}}>
                      <span style={{color:'var(--muted)'}}>Habitus recebe: </span>
                      <strong style={{color:'var(--accent)'}}>{fmt(Number(newClient.standard_value||0)-Number(newClient.value_to_professor||0))}</strong>
                    </div>
                  ) : null}
                  <div style={{display:'flex',gap:20,marginBottom:14,flexWrap:'wrap'}}>
                    <label style={{display:'flex',alignItems:'center',gap:8,fontSize:12,cursor:'pointer'}}>
                      <input type="checkbox" checked={newClient.has_pack} onChange={e=>setNewClient(f=>({...f,has_pack:e.target.checked}))}/>
                      Tem Pack
                    </label>
                    <label style={{display:'flex',alignItems:'center',gap:8,fontSize:12,cursor:'pointer'}}>
                      <input type="checkbox" checked={newClient.has_insurance} onChange={e=>setNewClient(f=>({...f,has_insurance:e.target.checked}))}/>
                      Tem Seguro
                    </label>
                    {newClient.has_insurance && (
                      <div style={{display:'flex',alignItems:'center',gap:6,fontSize:12}}>
                        <span style={{color:'var(--muted)'}}>Pago em:</span>
                        <select className="input" style={{padding:'3px 6px',fontSize:12}} value={newClient.insurance_month} onChange={e=>setNewClient(f=>({...f,insurance_month:e.target.value}))}>
                          {MONTHS.map(m=><option key={m} value={m}>{m}</option>)}
                        </select>
                        <input className="input" type="number" style={{width:70,padding:'3px 6px',fontSize:12}} value={newClient.insurance_year} onChange={e=>setNewClient(f=>({...f,insurance_year:e.target.value}))}/>
                      </div>
                    )}
                    <label style={{display:'flex',alignItems:'center',gap:8,fontSize:12,cursor:'pointer'}}>
                      <input type="checkbox" checked={newClient.has_invoice} onChange={e=>setNewClient(f=>({...f,has_invoice:e.target.checked}))}/>
                      Tem Fatura (IVA 23%)
                    </label>
                  </div>
                  <div style={{display:'flex',gap:8}}>
                    <button className="green-btn" onClick={addClient}>GUARDAR CLIENTE</button>
                    <button onClick={()=>setShowNewClient(false)} style={{background:'none',border:'1px solid var(--border)',color:'var(--muted)',borderRadius:8,padding:'6px 14px',fontSize:11,cursor:'pointer'}}>Cancelar</button>
                  </div>
                </div>
              )
            }
          </div>

          <div style={{display:'flex',gap:8,marginBottom:14,flexWrap:'wrap'}}>
            {[['all','Todos'],['unpaid','Por pagar'],['paid','Pagos']].map(([v,l])=>(
              <button key={v} onClick={()=>setFilter(v)} style={{background:filter===v?'var(--accent-bg)':'var(--card)',border:filter===v?'1px solid var(--accent)':'1px solid var(--border)',color:filter===v?'var(--accent)':'var(--muted)',fontSize:12,padding:'5px 14px',borderRadius:20,cursor:'pointer',fontWeight:filter===v?600:400}}>{l}</button>
            ))}
          </div>

          <div style={{display:'flex',flexDirection:'column',gap:10}}>
            {tableClients.length===0
              ? <div style={{textAlign:'center',padding:32,color:'var(--muted)',fontSize:13,border:'1px solid var(--border)',borderRadius:10}}>Nenhum cliente neste filtro.</div>
              : tableClients.map(c=>{
                  const p=isPaid(c.id); const tag=getTag(c.type);
                  const isEditing=editVal===c.id;
                  return (
                    <div key={c.id} className="cls-row" style={{marginBottom:0,opacity:p?0.6:1,borderLeft:`3px solid ${p?'var(--green)':'var(--border)'}`}}>
                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:10,flexWrap:'wrap',marginBottom:10}}>
                        <div style={{flex:'1 1 180px',minWidth:0}}>
                          <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}}>
                            {editingName === c.id ? (
                              <div style={{display:'flex',gap:4,alignItems:'center'}}>
                                <input
                                  autoFocus
                                  value={editNameVal}
                                  onChange={e=>setEditNameVal(e.target.value)}
                                  onKeyDown={e=>{if(e.key==='Enter')saveClientName(c);if(e.key==='Escape')setEditingName(null);}}
                                  style={{padding:'2px 7px',borderRadius:6,border:'1px solid var(--accent)',fontSize:13,fontFamily:'inherit',width:140}}
                                />
                                <button onClick={()=>saveClientName(c)} style={{background:'var(--green-bg)',border:'1px solid var(--green-b)',color:'var(--green)',borderRadius:5,padding:'4px 9px',fontSize:12,cursor:'pointer'}}>✓</button>
                                <button onClick={()=>setEditingName(null)} style={{background:'none',border:'1px solid var(--border)',color:'var(--muted)',borderRadius:5,padding:'4px 8px',fontSize:12,cursor:'pointer'}}>✕</button>
                              </div>
                            ) : (
                              <span style={{display:'flex',alignItems:'center',gap:4}}>
                                <span style={{fontWeight:700,fontSize:'clamp(13px,3.5vw,15px)'}}>{c.name}</span>
                                <button onClick={()=>{setEditingName(c.id);setEditNameVal(c.name);}} style={{display:'inline-flex',background:'none',border:'none',cursor:'pointer',color:'var(--muted)',padding:'2px 4px',lineHeight:1}} title="Editar nome"><Pencil size={12}/></button>
                              </span>
                            )}
                            <span style={{background:tag.bg,color:tag.c,fontSize:9,fontWeight:500,padding:'1px 5px',borderRadius:4}}>{c.type}</span>
                            {c.has_pack&&<span style={{background:'#EAF3DE',color:'#3B6D11',fontSize:9,fontWeight:500,padding:'1px 5px',borderRadius:4}}>PACK</span>}
                            <button onClick={e=>{e.stopPropagation();toggleInsuranceFlag(c);}} title={c.has_insurance?'Tem seguro (clica para desativar)':'Sem seguro (clica para ativar)'} style={{background:c.has_insurance?'#E6F1FB':'transparent',color:c.has_insurance?'#185FA5':'var(--muted)',fontSize:9,fontWeight:500,padding:'1px 5px',borderRadius:4,border:c.has_insurance?'1px solid #185FA5':'1px dashed var(--border)',cursor:'pointer'}}>SEG</button>
                            <button onClick={e=>{e.stopPropagation();toggleInvoice(c);}} title={c.has_invoice?'Tem fatura (clica para remover)':'Sem fatura (clica para ativar)'} style={{background:c.has_invoice?'#FFF3E0':'transparent',color:c.has_invoice?'#E65100':'var(--muted)',fontSize:9,fontWeight:500,padding:'1px 5px',borderRadius:4,border:c.has_invoice?'1px solid #E65100':'1px dashed var(--border)',cursor:'pointer'}}>FAT</button>
                          </div>
                          <div style={{fontSize:10,color:'var(--muted)',fontFamily:'monospace',marginTop:4}}>{c.sessions} · Total: {fmt(getValue(c.id))}</div>
                          {c.has_insurance && (
                            editingInsurance === c.id ? (
                              <div style={{display:'flex',gap:6,alignItems:'center',flexWrap:'wrap',marginTop:8}} onClick={e=>e.stopPropagation()}>
                                <select className="input" style={{padding:'6px 8px',fontSize:13}} value={editInsuranceVal.month} onChange={e=>setEditInsuranceVal(v=>({...v,month:e.target.value}))}>
                                  {MONTHS.map(m=><option key={m} value={m}>{m}</option>)}
                                </select>
                                <input className="input" type="number" style={{width:76,padding:'6px 8px',fontSize:13}} value={editInsuranceVal.year} onChange={e=>setEditInsuranceVal(v=>({...v,year:e.target.value}))}/>
                                <button onClick={()=>saveInsurance(c)} style={{background:'var(--green-bg)',border:'1px solid var(--green-b)',color:'var(--green)',borderRadius:6,padding:'7px 12px',fontSize:13,cursor:'pointer'}}>✓</button>
                                <button onClick={()=>setEditingInsurance(null)} style={{background:'none',border:'1px solid var(--border)',color:'var(--muted)',borderRadius:6,padding:'7px 10px',fontSize:13,cursor:'pointer'}}>✕</button>
                              </div>
                            ) : (() => {
                              const status = insuranceStatus(c);
                              const st = INSURANCE_STYLE[status];
                              const Icon = status==='expired' || status==='soon' ? AlertTriangle : Shield;
                              const text = status==='none'
                                ? 'Seguro — sem data, toca para indicar'
                                : `Seguro: ${c.insurance_month} ${c.insurance_year}` + (status==='expired' ? ' · VENCIDO, renovar!' : status==='soon' ? ' · a renovar em breve' : '');
                              return (
                                <button onClick={e=>{e.stopPropagation();openInsuranceEdit(c);}}
                                  style={{marginTop:8,display:'flex',alignItems:'center',gap:7,width:'100%',textAlign:'left',background:st.bg,color:st.c,fontSize:12,fontWeight:600,padding:'9px 12px',borderRadius:8,border:st.border,cursor:'pointer'}}>
                                  <Icon size={14} style={{flexShrink:0}}/><span>{text}</span>
                                </button>
                              );
                            })()
                          )}
                        </div>
                        <div style={{textAlign:'right'}}>
                          <div onClick={()=>isEditing?null:openEdit(c)} style={{cursor:'pointer',fontWeight:700,fontSize:'clamp(15px,4.5vw,19px)',borderBottom:'1px dashed var(--muted)',padding:'2px 0'}} title="Clica para editar">{fmt(getHabValue(c.id))}</div>
                          <div style={{fontSize:10,color:'var(--muted)',marginTop:3}}>Prof.: {fmt(getProfValue(c.id))}</div>
                        </div>
                      </div>

                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap',paddingTop:10,borderTop:'1px solid var(--border)'}}>
                        <span style={{fontSize:11,color:'var(--muted)',fontStyle:'italic'}}>
                          {getDate(c.id) || '— sem data —'}
                          {p && getReceivedBy(c.id) && <span> · recebido por {teachers.find(t=>t.id===getReceivedBy(c.id))?.name || '?'}</span>}
                        </span>
                        {payingClientId===c.id ? (
                          <div style={{display:'flex',gap:6,alignItems:'center',flexWrap:'wrap'}}>
                            <span style={{fontSize:11,color:'var(--muted)'}}>Quem recebeu?</span>
                            {[sara,cristina].filter(Boolean).map(t=>(
                              <button key={t.id} onClick={()=>markPaid(c,t.id)} style={{fontSize:12,fontWeight:600,padding:'7px 12px',borderRadius:6,cursor:'pointer',background:'var(--green-bg)',border:'1px solid var(--green-b)',color:'var(--green)'}}>{t.name.split(' ')[0]}</button>
                            ))}
                            <button onClick={()=>setPayingClientId(null)} style={{fontSize:12,padding:'7px 10px',borderRadius:6,cursor:'pointer',background:'none',border:'1px solid var(--border)',color:'var(--muted)'}}>✕</button>
                          </div>
                        ) : (
                          <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
                            <button onClick={()=>toggle(c)} style={{fontSize:12,fontWeight:600,padding:'8px 14px',borderRadius:6,cursor:'pointer',background:p?'var(--red-bg)':'var(--green-bg)',border:p?'1px solid var(--red-b)':'1px solid var(--green-b)',color:p?'var(--red)':'var(--green)'}}>
                              {p?'✕ Desfazer':'✓ Pago'}
                            </button>
                            <button onClick={()=>deactivateClient(c)} title="Desativar cliente" style={{fontSize:12,padding:'8px 12px',borderRadius:6,cursor:'pointer',background:'none',border:'1px solid var(--border)',color:'var(--muted)'}}>Desativar</button>
                          </div>
                        )}
                      </div>

                      {/* Edição inline do valor mensal */}
                      {isEditing&&(
                        <div style={{marginTop:10,paddingTop:10,borderTop:'1px dashed var(--border2)'}}>
                          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',gap:10,alignItems:'flex-end'}}>
                            <div>
                              <div style={{fontSize:10,color:'var(--muted)',marginBottom:4,fontFamily:'monospace',letterSpacing:1}}>VALOR TOTAL</div>
                              <input type="number" className="input" value={editForm.value} onChange={e=>setEditForm(f=>({...f,value:e.target.value}))} style={{fontSize:13}}/>
                            </div>
                            <div>
                              <div style={{fontSize:10,color:'var(--muted)',marginBottom:4,fontFamily:'monospace',letterSpacing:1}}>VALOR PROFESSOR</div>
                              <input type="number" className="input" value={editForm.professor_value} onChange={e=>setEditForm(f=>({...f,professor_value:e.target.value}))} style={{fontSize:13}}/>
                            </div>
                            <div>
                              <div style={{fontSize:10,color:'var(--muted)',marginBottom:4,fontFamily:'monospace',letterSpacing:1}}>PROFESSOR</div>
                              <select className="input" value={editForm.monthly_professor_id} onChange={e=>setEditForm(f=>({...f,monthly_professor_id:e.target.value}))}>
                                <option value="">— nenhum —</option>
                                {teachers.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
                              </select>
                            </div>
                            <div>
                              <div style={{fontSize:10,color:'var(--muted)',marginBottom:8,fontFamily:'monospace',letterSpacing:1}}>OPÇÕES</div>
                              <div style={{display:'flex',flexDirection:'column',gap:6}}>
                                <label style={{display:'flex',alignItems:'center',gap:6,fontSize:12,cursor:'pointer'}}>
                                  <input type="checkbox" checked={editForm.monthly_has_pack} onChange={e=>setEditForm(f=>({...f,monthly_has_pack:e.target.checked}))}/>
                                  Pack este mês
                                </label>
                                <label style={{display:'flex',alignItems:'center',gap:6,fontSize:12,cursor:'pointer',color:'#E65100',fontWeight:600}}>
                                  <input type="checkbox" checked={editForm.has_invoice||false} onChange={e=>setEditForm(f=>({...f,has_invoice:e.target.checked}))}/>
                                  Tem Fatura (IVA)
                                </label>
                                <label style={{display:'flex',alignItems:'center',gap:6,fontSize:12,cursor:'pointer',color:'var(--accent)',fontWeight:600}}>
                                  <input type="checkbox" checked={editForm.is_new_standard} onChange={e=>setEditForm(f=>({...f,is_new_standard:e.target.checked}))}/>
                                  Novo valor standard
                                </label>
                              </div>
                            </div>
                            <div style={{display:'flex',gap:6}}>
                              <button onClick={()=>saveValue(c.id)} style={{background:'var(--green-bg)',border:'1px solid var(--green-b)',color:'var(--green)',borderRadius:6,padding:'8px 14px',fontSize:12,fontWeight:700,cursor:'pointer'}}>✓ Guardar</button>
                              <button onClick={()=>{setEditVal(null);setEditForm({});}} style={{background:'var(--red-bg)',border:'1px solid var(--red-b)',color:'var(--red)',borderRadius:6,padding:'8px 14px',fontSize:12,cursor:'pointer'}}>✕</button>
                            </div>
                          </div>
                          <div style={{marginTop:8,fontSize:11,color:'var(--accent)'}}>
                            Habitus recebe: <strong>{fmt(Number(editForm.value||0)-Number(editForm.professor_value||0))}</strong>
                            {editForm.is_new_standard&&<span style={{marginLeft:12,background:'var(--accent)',color:'#fff',padding:'1px 7px',borderRadius:4,fontSize:10}}>Atualiza standard</span>}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
            }
          </div>

          {inactive.length > 0 && (
            <div style={{marginTop:16}}>
              <button
                onClick={()=>setShowInactive(v=>!v)}
                style={{background:'none',border:'none',cursor:'pointer',color:'var(--muted)',fontSize:12,fontFamily:'monospace',padding:'4px 0',display:'flex',alignItems:'center',gap:6}}
              >
                {showInactive ? '▾' : '▸'} INATIVOS ({inactive.length})
              </button>
              {showInactive && (
                <div style={{display:'flex',flexDirection:'column',gap:6,marginTop:8}}>
                  {inactive.map(c=>(
                    <div key={c.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap',padding:'10px 14px',border:'1px solid var(--border)',borderRadius:10,opacity:0.6}}>
                      <div style={{minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:600,textDecoration:'line-through',color:'var(--muted)'}}>{c.name}</div>
                        <div style={{fontSize:11,color:'var(--muted)',marginTop:2}}>{c.type} · {c.sessions}</div>
                      </div>
                      <button
                        onClick={()=>reactivateClient(c)}
                        style={{fontSize:12,padding:'7px 13px',borderRadius:6,cursor:'pointer',background:'var(--accent-bg)',border:'1px solid var(--accent)',color:'var(--accent)',fontWeight:600}}
                      >Reativar</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>)}

        {/* ── DESPESAS ──────────────────────────────── */}
        {tab==='expenses' && (
          <div>
            <div className="card" style={{marginBottom:16}}>
              <div className="card-title">ADICIONAR DESPESA</div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:10,marginBottom:10}}>
                <input className="input" placeholder="Descrição" value={newCost.label} onChange={e=>setNewCost(f=>({...f,label:e.target.value}))}/>
                <input className="input" type="number" placeholder="Valor €" value={newCost.value} onChange={e=>setNewCost(f=>({...f,value:e.target.value}))}/>
                <select className="input" value={newCost.type} onChange={e=>setNewCost(f=>({...f,type:e.target.value}))}>
                  <option value="regular">Regular</option>
                  <option value="sporadic">Esporádica</option>
                </select>
                <input className="input" type="date" value={newCost.expense_date} onChange={e=>setNewCost(f=>({...f,expense_date:e.target.value}))}/>
              </div>
              <button className="green-btn" onClick={addCost}>ADICIONAR</button>
            </div>

            {[['regular','DESPESAS REGULARES',regularCosts],['sporadic','DESPESAS ESPORÁDICAS',sporadicCosts]].map(([type,title,list])=>(
              <div key={type} style={{marginBottom:16}}>
                <div className="admin-day-title">{title}</div>
                <div style={{border:'1px solid var(--border)',borderRadius:10,overflow:'hidden'}}>
                  {list.length===0
                    ? <div style={{padding:20,textAlign:'center',fontFamily:'monospace',fontSize:12,color:'var(--muted)'}}>Sem despesas.</div>
                    : list.map(c=>(
                      <div key={c.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'10px 14px',borderBottom:'1px solid var(--border)',fontSize:12}}>
                        <div>
                          <span>{c.label}</span>
                          {c.expense_date&&<span style={{fontFamily:'monospace',fontSize:10,color:'var(--muted)',marginLeft:8}}>{new Date(c.expense_date).toLocaleDateString('pt-PT')}</span>}
                        </div>
                        <div style={{display:'flex',alignItems:'center',gap:12}}>
                          <span style={{fontWeight:600}}>{fmt(c.value)}</span>
                          <button className="del-btn" onClick={()=>api.delete(`/finance/costs/${c.id}`).then(loadAll)}>✕</button>
                        </div>
                      </div>
                    ))
                  }
                  <div style={{display:'flex',justifyContent:'space-between',padding:'10px 14px',background:'var(--card2)',fontWeight:600,fontSize:12}}>
                    <span style={{color:'var(--muted)'}}>Total</span>
                    <span style={{color:'var(--red)'}}>{fmt(list.reduce((s,c)=>s+Number(c.value),0))}</span>
                  </div>
                </div>
              </div>
            ))}

            {withInvoice.length > 0 && (
              <div style={{marginBottom:16}}>
                <div className="admin-day-title">IVA POR FATURA (23%)</div>
                <div style={{border:'1px solid var(--border)',borderRadius:10,overflow:'hidden'}}>
                  {withInvoice.map(c=>(
                    <div key={c.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'10px 14px',borderBottom:'1px solid var(--border)',fontSize:12}}>
                      <span style={{color:'var(--muted)'}}>{c.name}</span>
                      <div style={{display:'flex',alignItems:'center',gap:8}}>
                        <span style={{fontFamily:'monospace',fontSize:11,color:'var(--muted)'}}>
                          {fmt(getValue(c.id))} × 23%
                        </span>
                        <span style={{fontWeight:600,color:'var(--red)'}}>{fmt(getValue(c.id)*0.23)}</span>
                      </div>
                    </div>
                  ))}
                  <div style={{display:'flex',justifyContent:'space-between',padding:'10px 14px',background:'var(--card2)',fontWeight:600,fontSize:12}}>
                    <span style={{color:'var(--muted)'}}>Total IVA</span>
                    <span style={{color:'var(--red)'}}>{fmt(ivaTotal)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── PROFESSORES ───────────────────────────── */}
        {tab==='teachers' && (
          <div>
            {teachers.map(t=>{
              const mt = getMonthTotal(t.id);
              const vps = Number(t.value_per_session||0);
              const localCount = localSessions[t.id] !== undefined ? localSessions[t.id] : mt.session_count;
              const sessTotal = localCount * vps;
              const cliTotal = getClientProfTotal(t.id);
              const tClients = withVal.filter(c=>(getVal(c.id)?.monthly_professor_id||c.professor_id)===t.id);
              return(
                <div key={t.id} className="cls-row" style={{borderLeft:`3px solid ${mt.is_expense?'var(--red)':'var(--accent)'}`,marginBottom:12}}>
                  <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:14,flexWrap:'wrap',gap:8}}>
                    <span style={{fontWeight:900,fontSize:16,letterSpacing:1}}>{t.name.toUpperCase()}</span>
                    <span style={{fontFamily:'monospace',fontSize:16,color:'var(--accent)',fontWeight:700}}>{fmt(sessTotal+cliTotal)}</span>
                  </div>

                  {/* Clientes deste professor */}
                  {tClients.length>0&&(
                    <div style={{marginBottom:12}}>
                      <div style={{fontSize:10,color:'var(--muted)',letterSpacing:1.5,textTransform:'uppercase',marginBottom:6}}>Clientes</div>
                      <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
                        {tClients.map(c=>(
                          <div key={c.id} style={{display:'inline-flex',alignItems:'center',gap:6,background:'var(--card2)',border:'1px solid var(--border)',borderRadius:8,padding:'5px 10px',fontSize:11}}>
                            <span>{c.name}</span>
                            <span style={{fontFamily:'monospace',fontWeight:600,color:'var(--accent)'}}>{fmt(getProfValue(c.id))}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Sessões mensais */}
                  <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
                    <div style={{display:'flex',alignItems:'center',gap:8}}>
                      <input
                        type="number" min="0"
                        value={localCount}
                        onChange={e => setLocalSessions(prev=>({...prev,[t.id]:Number(e.target.value)}))}
                        onBlur={e => saveMonthTotal(t.id, Number(e.target.value), mt.is_expense)}
                        style={{width:64,padding:'5px 8px',borderRadius:6,border:'1px solid var(--border)',fontFamily:'monospace',fontSize:14,textAlign:'center'}}
                      />
                      <span style={{fontFamily:'monospace',fontSize:12,color:'var(--muted)'}}>sessões ×</span>
                      {editSessVal[t.id]!==undefined
                        ? <div style={{display:'flex',gap:4,alignItems:'center'}}>
                            <input type="number" defaultValue={vps} autoFocus style={{width:70,padding:'3px 6px',borderRadius:6,border:'1px solid var(--accent)',fontFamily:'monospace',fontSize:12}}
                              onKeyDown={e=>{if(e.key==='Enter')saveSessionValue(t.id,e.target.value);if(e.key==='Escape')setEditSessVal({});}}/>
                            <button onClick={e=>saveSessionValue(t.id,e.target.previousSibling?.value||vps)} style={{background:'var(--green-bg)',border:'1px solid var(--green-b)',color:'var(--green)',borderRadius:5,padding:'2px 7px',fontSize:11,cursor:'pointer'}}>✓</button>
                          </div>
                        : <span onClick={()=>setEditSessVal({[t.id]:vps})} style={{cursor:'pointer',fontWeight:600,borderBottom:'1px dashed var(--muted)',fontFamily:'monospace',fontSize:12}}>{fmt(vps)}</span>
                      }
                      <span style={{fontFamily:'monospace',fontSize:12,color:'var(--muted)'}}>=</span>
                      <span style={{fontFamily:'monospace',fontSize:14,fontWeight:700,color:'var(--accent)'}}>{fmt(sessTotal)}</span>
                    </div>
                    <label style={{display:'flex',alignItems:'center',gap:7,cursor:'pointer',fontSize:12,padding:'5px 12px',borderRadius:8,border:`1px solid ${mt.is_expense?'var(--red-b)':'var(--border)'}`,background:mt.is_expense?'var(--red-bg)':'var(--card2)'}}>
                      <input
                        type="checkbox"
                        checked={mt.is_expense}
                        onChange={e => saveMonthTotal(t.id, localCount, e.target.checked)}
                      />
                      <span style={{color:mt.is_expense?'var(--red)':'var(--muted)',fontWeight:mt.is_expense?600:400}}>
                        {mt.is_expense ? `Despesa confirmada · ${fmt(sessTotal)}` : 'Confirmar como despesa'}
                      </span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ── AVISOS ────────────────────────────────── */}
        {tab==='alerts' && (
          <div>
            {totalAlerts===0 ? (
              <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:8,padding:'40px 20px',color:'var(--muted)',fontSize:13}}>
                <PartyPopper size={28} style={{color:'var(--accent)'}}/>
                Tudo em dia — sem pagamentos em falta nem seguros a renovar.
              </div>
            ) : (<>
              <div style={{marginBottom:20}}>
                <div style={{fontSize:11,fontWeight:600,letterSpacing:1.5,textTransform:'uppercase',color:'var(--muted)',marginBottom:10}}>
                  Pagamentos em falta ({month}) — {unpaidAlerts.length}
                </div>
                {unpaidAlerts.length===0 ? (
                  <div style={{fontSize:12,color:'var(--muted)',fontStyle:'italic'}}>Sem pagamentos em falta.</div>
                ) : (
                  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(230px,1fr))',gap:12}}>
                    {unpaidAlerts.map(c=>{
                      const tag=getTag(c.type);
                      return (
                        <div key={c.id} style={{background:'var(--card)',border:'1px solid var(--red-b)',borderRadius:10,padding:'12px 14px'}}>
                          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:10,gap:8}}>
                            <div>
                              <div style={{fontWeight:700,fontSize:14,marginBottom:3}}>{c.name}</div>
                              <span style={{background:tag.bg,color:tag.c,fontSize:9,fontWeight:500,padding:'1px 5px',borderRadius:4}}>{c.type}</span>
                            </div>
                            <div style={{fontFamily:'monospace',fontWeight:700,fontSize:16,color:'var(--red)',whiteSpace:'nowrap'}}>{fmt(getValue(c.id))}</div>
                          </div>
                          {payingClientId===c.id ? (
                            <div style={{display:'flex',gap:4,flexWrap:'wrap'}}>
                              {[sara,cristina].filter(Boolean).map(t=>(
                                <button key={t.id} onClick={()=>markPaid(c,t.id)} style={{flex:'1 1 70px',fontSize:11,fontWeight:600,padding:'7px',borderRadius:6,cursor:'pointer',background:'var(--green-bg)',border:'1px solid var(--green-b)',color:'var(--green)'}}>{t.name.split(' ')[0]}</button>
                              ))}
                              <button onClick={()=>setPayingClientId(null)} style={{fontSize:11,padding:'7px 10px',borderRadius:6,cursor:'pointer',background:'none',border:'1px solid var(--border)',color:'var(--muted)'}}>✕</button>
                            </div>
                          ) : (
                            <button onClick={()=>toggle(c)} style={{width:'100%',fontSize:11,fontWeight:600,padding:'7px',borderRadius:6,cursor:'pointer',background:'var(--green-bg)',border:'1px solid var(--green-b)',color:'var(--green)'}}>✓ Marcar como pago</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <div style={{fontSize:11,fontWeight:600,letterSpacing:1.5,textTransform:'uppercase',color:'var(--muted)',marginBottom:10}}>
                  Seguros a renovar — {insuranceAlerts.length}
                </div>
                {insuranceAlerts.length===0 ? (
                  <div style={{fontSize:12,color:'var(--muted)',fontStyle:'italic'}}>Sem seguros a renovar.</div>
                ) : (
                  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(230px,1fr))',gap:12}}>
                    {insuranceAlerts.map(c=>{
                      const tag=getTag(c.type);
                      const status=insuranceStatus(c);
                      const expired=status==='expired';
                      return (
                        <div key={c.id} style={{background:'var(--card)',border:`1px solid ${expired?'var(--red-b)':'#E65100'}`,borderRadius:10,padding:'12px 14px'}}>
                          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:6,gap:8}}>
                            <div>
                              <div style={{fontWeight:700,fontSize:14,marginBottom:3}}>{c.name}</div>
                              <span style={{background:tag.bg,color:tag.c,fontSize:9,fontWeight:500,padding:'1px 5px',borderRadius:4}}>{c.type}</span>
                            </div>
                            <span style={{fontSize:9,fontWeight:700,padding:'2px 7px',borderRadius:4,whiteSpace:'nowrap',background:expired?'var(--red-bg)':'#FFF3E0',color:expired?'var(--red)':'#E65100'}}>
                              {expired?'VENCIDO':'A RENOVAR'}
                            </span>
                          </div>
                          <div style={{fontSize:11,color:'var(--muted)',marginBottom:10}}>Pago em {c.insurance_month} {c.insurance_year}</div>
                          {editingInsurance===c.id ? (
                            <div style={{display:'flex',gap:4,alignItems:'center'}}>
                              <select className="input" style={{flex:1,padding:'5px 6px',fontSize:11}} value={editInsuranceVal.month} onChange={e=>setEditInsuranceVal(v=>({...v,month:e.target.value}))}>
                                {MONTHS.map(m=><option key={m} value={m}>{m}</option>)}
                              </select>
                              <input className="input" type="number" style={{width:64,padding:'5px 6px',fontSize:11}} value={editInsuranceVal.year} onChange={e=>setEditInsuranceVal(v=>({...v,year:e.target.value}))}/>
                              <button onClick={()=>saveInsurance(c)} style={{background:'var(--green-bg)',border:'1px solid var(--green-b)',color:'var(--green)',borderRadius:6,padding:'5px 9px',fontSize:11,cursor:'pointer'}}>✓</button>
                              <button onClick={()=>setEditingInsurance(null)} style={{background:'none',border:'1px solid var(--border)',color:'var(--muted)',borderRadius:6,padding:'5px 8px',fontSize:11,cursor:'pointer'}}>✕</button>
                            </div>
                          ) : (
                            <button onClick={()=>openInsuranceEdit(c)} style={{width:'100%',fontSize:11,fontWeight:600,padding:'7px',borderRadius:6,cursor:'pointer',background:expired?'var(--red-bg)':'#FFF3E0',border:`1px solid ${expired?'var(--red-b)':'#E65100'}`,color:expired?'var(--red)':'#E65100'}}>↻ Atualizar pagamento</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>)}
          </div>
        )}
      </>)}
    </div>
  );
}