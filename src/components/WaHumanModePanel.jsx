// src/components/WaHumanModePanel.jsx
//
// Owner only: every WhatsApp chat the booking bot is paused on because a
// staff member took it over (medifleet-backend GET /api/whatsapp-chats/
// human-mode). Who is handling it, since when, their last reply, and when
// the bot takes it back automatically (no staff reply for 2 hours by
// default). "Open" opens the chat; "Hand back" returns it to the bot now.
// Renders nothing while no chat is in human mode.
import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { UserRound, RotateCcw, MessageCircle, ChevronDown, ChevronUp, Clock } from 'lucide-react';
import { waChatsApi } from '../api/client';
import { Btn, custPhone, fmtDateTime } from './ui';

const POLL_MS = 30000;

// "in 1 h 20 min" / "in 4 min" / "any moment now"
function untilText(iso, now) {
  if (!iso) return null;
  const min = Math.round((new Date(iso).getTime() - now) / 60000);
  if (min <= 0) return 'any moment now';
  const h = Math.floor(min / 60);
  return `in ${h ? `${h} h ` : ''}${min % 60 || !h ? `${min % 60} min` : ''}`.trim();
}

const timeOnly = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');

export default function WaHumanModePanel({ onOpen, refreshKey }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(null); // customerRef being handed back
  const [now, setNow] = useState(Date.now());
  const seq = useRef(0);

  const load = async () => {
    const id = ++seq.current;
    try {
      const { data: d } = await waChatsApi.humanMode();
      if (id === seq.current) { setData(d); setNow(Date.now()); }
    } catch { /* keep the last list; the page shows its own errors */ }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const handBack = async (c) => {
    setBusy(c.customerRef);
    try {
      await waChatsApi.handback(c.customerRef);
      toast.success('Handed back — the bot is replying to this customer again');
      await load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not hand this chat back.');
    } finally { setBusy(null); }
  };

  const chats = data?.chats || [];
  if (!chats.length) return null;
  const mins = data.autoHandbackMinutes;
  const limit = mins ? (mins % 60 ? `${mins} minutes` : `${mins / 60} hour${mins === 60 ? '' : 's'}`) : null;

  return (
    <div className="card mb-4" style={{ borderColor: 'rgba(59,158,255,.35)', background: 'rgba(59,158,255,.05)' }} data-human-panel>
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-2 text-left" aria-expanded={open}>
        <UserRound size={16} style={{ color: 'var(--blue)' }} />
        <span className="text-sm font-bold" style={{ color: 'var(--text)' }}>Bot paused — staff handling</span>
        <span className="text-xs font-bold px-2 py-0.5 rounded-full" style={{ background: 'var(--blue)', color: '#fff' }} data-human-count>{chats.length}</span>
        <span className="ml-auto" style={{ color: 'var(--text3)' }}>{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
      </button>
      {open && (
        <>
          <div className="text-[11px] mt-1 mb-2" style={{ color: 'var(--text3)' }}>
            {limit
              ? `The bot does not reply to these customers. Each goes back to the bot automatically after ${limit} with no staff reply.`
              : 'The bot does not reply to these customers until someone hands the chat back.'}
          </div>
          <div className="flex flex-col gap-2">
            {chats.map((c) => (
              <div key={c.customerRef} className="rounded-xl p-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }} data-human-row>
                <div className="min-w-0 flex-1" style={{ minWidth: 180 }}>
                  <div className="text-sm font-bold font-mono">{custPhone(c.phone, c.phoneMasked)}</div>
                  <div className="text-[11px]" style={{ color: 'var(--text2)' }}>
                    <b>{c.mode?.byName || 'Staff'}</b> since {fmtDateTime(c.mode?.at)}
                    {c.assignee && c.assignee.name !== c.mode?.byName ? ` · assigned to ${c.assignee.name}` : ''}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text3)' }}>
                    Last staff reply: {c.lastStaffReplyAt ? fmtDateTime(c.lastStaffReplyAt) : 'none yet'}
                    {c.lastCustomerAt ? ` · customer last wrote ${fmtDateTime(c.lastCustomerAt)}` : ''}
                  </div>
                  {c.lastMessage?.preview && (
                    <div className="text-[11px] truncate" style={{ color: 'var(--text3)' }}>
                      {c.lastMessage.direction === 'inbound' ? 'Customer: ' : ''}{c.lastMessage.preview}
                    </div>
                  )}
                  {c.mode?.autoHandbackAt && (
                    <div className="text-[11px] inline-flex items-center gap-1 mt-0.5 font-semibold" style={{ color: 'var(--amber)' }} data-auto-handback>
                      <Clock size={11} /> Back to bot {untilText(c.mode.autoHandbackAt, now)} ({timeOnly(c.mode.autoHandbackAt)}) unless staff reply
                    </div>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <Btn size="sm" type="button" variant="ghost" onClick={() => onOpen?.(c)} data-human-open><MessageCircle size={13} /> Open</Btn>
                  <Btn size="sm" type="button" variant="ghost" onClick={() => handBack(c)} disabled={busy === c.customerRef} data-human-handback><RotateCcw size={13} /> Hand back</Btn>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
