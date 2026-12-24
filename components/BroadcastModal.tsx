'use client';
import { useState } from 'react';
import { dbGet, dbCreate, dbUpdate } from '@/lib/api-db';
import { useToast } from '@/lib/toast';
import { normPhone } from '@/lib/customer-tag';

// Broadcast WA — compose template lalu kirim satu-per-satu via wa.me.
// wa.me = buka WhatsApp dengan teks sudah terisi (nama auto). User tap Send
// manual. Lampiran gambar TIDAK didukung wa.me (butuh gateway WA). Tiap nomor
// yang ditandai terkirim → dicatat follow-up + tanggal follow-up berikutnya.
// Dipakai di All Customer & tab DP (shared).

export type BroadcastRecipient = {
  customer_nama: string;
  customer_phone: string;
  customer_kabupaten?: string;
};

export const DEFAULT_TEMPLATE = 'Halo {nama}, terima kasih sudah mempercayakan order ke AYRES 🙏\nApakah ada rencana order lagi? Kami siap bantu desain & produksinya. Balas pesan ini ya 😊';

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function waTextLink(phone: string, text: string): string {
  const p = normPhone(phone);
  return p ? `https://wa.me/${p}?text=${encodeURIComponent(text)}` : '';
}
function applyTemplate(tpl: string, row: BroadcastRecipient): string {
  return (tpl || '')
    .replace(/\{nama\}/gi, row.customer_nama || '')
    .replace(/\{kota\}/gi, row.customer_kabupaten || '')
    .replace(/\{kab\}/gi, row.customer_kabupaten || '');
}
const AVATAR_COLORS = ['#0EA5A4', '#3B82F6', '#10B981', '#F97316', '#8B5CF6', '#F43F5E', '#F59E0B', '#06B6D4', '#EC4899', '#6366F1'];
function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

// Upsert 1 baris follow-up per nomor (UNIQUE phone). Tidak menyentuh temperatur.
async function upsertFollowup(row: BroadcastRecipient, nextDate: string, note: string) {
  const phone = normPhone(row.customer_phone);
  if (!phone) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const existing = await dbGet<any>('customer_followup', undefined, { phone });
  const payload = {
    customer_nama: row.customer_nama || '',
    last_followup_at: todayISO(),
    next_followup_at: nextDate || null,
    note: (note || '').slice(0, 1000),
  };
  if (existing.length) {
    await dbUpdate('customer_followup', existing[0].id, { ...payload, fu_count: (Number(existing[0].fu_count) || 0) + 1 });
  } else {
    await dbCreate('customer_followup', { phone, ...payload, fu_count: 1 });
  }
}

export default function BroadcastModal({ recipients, onClose, onDone }: {
  recipients: BroadcastRecipient[]; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [tpl, setTpl] = useState(DEFAULT_TEMPLATE);
  const [phase, setPhase] = useState<'compose' | 'send'>('compose');
  const [idx, setIdx] = useState(0);
  const [nextDate, setNextDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [sentCount, setSentCount] = useState(0);

  const total = recipients.length;
  const current = recipients[idx];
  const preview = current ? applyTemplate(tpl, current) : '';

  function openWA() {
    if (!current) return;
    const link = waTextLink(current.customer_phone, applyTemplate(tpl, current));
    if (link) window.open(link, '_blank', 'noopener,noreferrer');
  }
  function advance() {
    if (idx + 1 >= total) { finish(); return; }
    setIdx(i => i + 1);
    setNextDate('');
  }
  function finish() {
    toast.success('Broadcast selesai', `${sentCount} customer ditandai follow-up.`);
    onDone();
  }
  async function markSentNext() {
    if (!current) return;
    setSaving(true);
    try {
      await upsertFollowup(current, nextDate, applyTemplate(tpl, current));
      setSentCount(c => c + 1);
      advance();
    } catch (e) {
      toast.error('Gagal catat follow-up', String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-2xl bg-[var(--surface-1)] border border-[var(--border)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)] bg-[var(--surface-2)]">
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-[var(--success)]" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.979-1.207z" /></svg>
            <span className="text-sm font-bold text-[var(--text)]">Broadcast WhatsApp · {total} customer</span>
          </div>
          <button onClick={onClose} className="text-[var(--text-muted)] hover:text-[var(--text)] p-1 rounded hover:bg-[var(--hover)]">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {phase === 'compose' ? (
          <div className="p-5 space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--text-subtle)] uppercase tracking-wider mb-1">Pesan</label>
              <textarea value={tpl} onChange={e => setTpl(e.target.value)} rows={6}
                className="w-full rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] px-3 py-2 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] resize-y" />
              <p className="text-[11px] text-[var(--text-subtle)] mt-1">
                Token: <code className="text-[var(--accent)]">{'{nama}'}</code> (nama customer), <code className="text-[var(--accent)]">{'{kota}'}</code> (kab/kota) — otomatis diganti per customer.
              </p>
            </div>
            {current && (
              <div className="rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] p-3">
                <p className="text-[11px] text-[var(--text-subtle)] mb-1">Contoh untuk <strong className="text-[var(--text)]">{current.customer_nama}</strong>:</p>
                <p className="text-sm text-[var(--text)] whitespace-pre-wrap">{preview}</p>
              </div>
            )}
            <div className="rounded-lg bg-[var(--warning-soft)] border border-[var(--warning)]/30 p-2.5 text-[11px] text-[var(--warning)]">
              Mode wa.me: WhatsApp dibuka per nomor dgn teks sudah terisi, kamu tap <strong>Kirim</strong> manual. Lampiran gambar belum didukung (perlu gateway WA).
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]">Batal</button>
              <button onClick={() => { setPhase('send'); setIdx(0); }} disabled={total === 0 || !tpl.trim()}
                className="px-4 py-2 rounded-lg bg-[var(--success)] hover:brightness-110 disabled:opacity-40 text-white text-sm font-semibold">
                Mulai kirim ({total})
              </button>
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-3">
            {/* Progress */}
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>Customer {Math.min(idx + 1, total)} dari {total}</span>
              <span>{sentCount} terkirim</span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--hover)] overflow-hidden">
              <div className="h-full bg-[var(--success)] transition-all" style={{ width: `${total ? (idx / total) * 100 : 0}%` }} />
            </div>

            {current ? (
              <>
                <div className="rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-full grid place-items-center text-white text-[11px] font-bold shrink-0" style={{ background: avatarColor(current.customer_nama || '?') }}>
                      {initials(current.customer_nama || '?')}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text)] truncate text-sm">{current.customer_nama}</div>
                      <div className="text-[11px] text-[var(--text-subtle)]">{current.customer_phone}</div>
                    </div>
                  </div>
                  <p className="text-sm text-[var(--text)] whitespace-pre-wrap max-h-32 overflow-y-auto">{preview}</p>
                </div>

                <button onClick={openWA}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--success)] hover:brightness-110 text-white text-sm font-semibold">
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.817 11.817 0 018.413 3.488 11.824 11.824 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.979-1.207z" /></svg>
                  Buka WhatsApp
                </button>

                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-subtle)] uppercase tracking-wider mb-1">Jadwal follow-up berikutnya (opsional)</label>
                  <input type="date" value={nextDate} onChange={e => setNextDate(e.target.value)}
                    className="w-full rounded-lg bg-[var(--surface-inset)] border border-[var(--border)] px-3 py-2 text-sm text-[var(--text)] focus:outline-none focus:border-[var(--accent)] date-input" />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button onClick={advance} disabled={saving} className="px-3 py-2 rounded-lg text-sm text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]">Lewati</button>
                  <button onClick={markSentNext} disabled={saving}
                    className="px-4 py-2 rounded-lg bg-[var(--accent)] hover:brightness-110 disabled:opacity-40 text-white text-sm font-semibold">
                    {saving ? 'Menyimpan…' : (idx + 1 >= total ? 'Tandai terkirim & selesai' : 'Tandai terkirim & lanjut')}
                  </button>
                </div>
              </>
            ) : (
              <div className="py-8 text-center">
                <p className="text-sm text-[var(--text-muted)]">Semua customer selesai diproses.</p>
                <button onClick={finish} className="mt-3 px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold">Selesai</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
