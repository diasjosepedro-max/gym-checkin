import { useState, useEffect } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';

// ── Toast (aviso de sucesso/erro que aparece e desaparece sozinho) ──────────
let toastListener = null;
let toastSeq = 0;

export function toast(message, type = 'success') {
  if (toastListener) toastListener({ id: ++toastSeq, message, type });
}

export function ToastHost() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    toastListener = (t) => {
      setItems(prev => [...prev, t]);
      setTimeout(() => setItems(prev => prev.filter(x => x.id !== t.id)), 2800);
    };
    return () => { toastListener = null; };
  }, []);
  if (!items.length) return null;
  return (
    <div style={{ position:'fixed', bottom:18, left:'50%', transform:'translateX(-50%)', zIndex:200, display:'flex', flexDirection:'column', gap:8, alignItems:'center', pointerEvents:'none', maxWidth:'calc(100vw - 24px)' }}>
      {items.map(t => (
        <div key={t.id} style={{ display:'flex', alignItems:'center', gap:8, background:t.type==='error'?'var(--red)':'var(--text)', color:'#fff', padding:'10px 18px', borderRadius:30, fontSize:13, fontWeight:600, boxShadow:'0 8px 24px rgba(0,0,0,.22)', animation:'toast-in .22s ease-out' }}>
          {t.type==='error' ? <XCircle size={16}/> : <CheckCircle2 size={16}/>}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

// ── Confirmação (substitui window.confirm) ──────────────────────────────────
let confirmListener = null;

export function confirmDialog(message, opts = {}) {
  return new Promise(resolve => { if (confirmListener) confirmListener({ message, opts, resolve }); });
}

export function ConfirmHost() {
  const [state, setState] = useState(null);
  useEffect(() => { confirmListener = setState; return () => { confirmListener = null; }; }, []);
  if (!state) return null;
  const { message, opts, resolve } = state;
  function close(result) { setState(null); resolve(result); }
  return (
    <div className="modal-overlay" onClick={() => close(false)}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth:360 }}>
        <div className="modal-handle"/>
        {opts.title && <div className="modal-title" style={{ marginBottom:12, fontSize:18 }}>{opts.title}</div>}
        <div style={{ fontSize:14, marginBottom:20, color:'var(--text)', lineHeight:1.5, whiteSpace:'pre-line' }}>{message}</div>
        <div style={{ display:'flex', gap:8 }}>
          <button
            onClick={() => close(true)}
            className={opts.danger ? undefined : 'green-btn'}
            style={opts.danger ? { flex:1, background:'var(--red)', color:'#fff', border:'none', borderRadius:10, padding:'10px 24px', fontSize:13, fontWeight:700, cursor:'pointer' } : { flex:1 }}
          >{opts.confirmLabel || 'Confirmar'}</button>
          <button onClick={() => close(false)} style={{ background:'none', border:'1px solid var(--border)', color:'var(--muted)', borderRadius:8, padding:'10px 16px', fontSize:13, cursor:'pointer' }}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}
