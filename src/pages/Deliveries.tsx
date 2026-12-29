import {onRoute} from '../lib/routeProducts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRightLeft, Mic, Pencil, Undo2 } from 'lucide-react';
import { supabase, todayIST } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { normalizePhone } from '../lib/logic';
import { addDays } from '../lib/dashboard';
import { fetchAll } from '../lib/fetchAll';
import { formatMobile, formatQtyShort, longDate, uiLang } from '../lib/ui';
import { openWhatsApp, markSent, type WaLog } from '../lib/whatsapp';
import { isDemoRecipient } from '../lib/demoLogic';
import { type Product, type Plan } from '../lib/delivery';
import { eligible, logOf, nice, type Row } from '../lib/deliveryRows';
import WaPreview from '../components/WaPreview';
import HandsFree from '../components/HandsFree';
import VoiceEntry from '../components/VoiceEntry';
import DeliveryReview, { type Review, type Request } from '../components/DeliveryReview';
import DeliveryTotals from '../components/DeliveryTotals';
import { ErrorBox, InfoBox, StatusBadge } from '../components/ui';

export default function Deliveries() {
  const { businessId } = useAuth();
  const [date, setDate] = useState(todayIST);
  return businessId ? (
    <DeliveryDay key={businessId + date} businessId={businessId} date={date} setDate={setDate} />
  ) : null;
}

function DeliveryDay({
  businessId,
  date,
  setDate,
}: {
  businessId: string;
  date: string;
  setDate: (date: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { session, role } = useAuth();
  const lang = uiLang(i18n.language);
  const [rows, setRows] = useState<Row[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [q, setQ] = useState('');
  const [area, setArea] = useState('');
  const [status, setStatus] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [handsFree, setHandsFree] = useState(false);
  const [voice, setVoice] = useState(false);
  const [form, setForm] = useState<Review | null>(null);
  const saving = useRef(false);
  const sequence = useRef(0);
  const canEdit = (r: Row) => role !== 'worker' || !r.worker_id || r.worker_id === session?.user.id;
  const load = useCallback(async () => {
    const token = ++sequence.current;
    try {
      const [records, catalogue, prices] = await Promise.all([
        fetchAll<Row>((f, e) =>
          supabase
            .from('delivery_records')
            .select(
              'id,customer_id,worker_id,demo_batch_id,status,version,delivered_at,customers(name,phone,whatsapp,address,area,language,instructions,active,paused_from),delivery_items(id,product_id,planned_qty,actual_qty,rate_paise,unit,priced_at,packet_ml_at_delivery,products(name)),whatsapp_logs(id,status,message)',
            )
            .eq('business_id', businessId)
            .eq('delivery_date', date)
            .order('created_at')
            .order('id')
            .range(f, e),
        ),
        fetchAll<Product>((f, e) =>
          supabase
            .from('products')
            .select('id,name,brand,category,packet_ml,unit,price_paise,active,demo_batch_id')
            .eq('business_id', businessId)
            .order('name')
            .order('id')
            .range(f, e),
        ),
        fetchAll<Plan>((f, e) =>
          supabase
            .from('customer_product_plans')
            .select('customer_id,product_id,price_paise,custom_price,start_date,end_date')
            .eq('business_id', businessId)
            .eq('active', true)
            .eq('custom_price', true)
            .lte('start_date', date)
            .or('end_date.is.null,end_date.gte.' + date)
            .order('created_at', { ascending: false })
            .order('id')
            .range(f, e),
        ),
      ]);
      if (sequence.current !== token) return;
      setRows(records);
      setProducts(catalogue.map(p=>p.demo_batch_id||onRoute(p)?p:{...p,active:false}));
      setPlans(prices);
      setReady(true);
      setLoadError('');
    } catch (e) {
      if (sequence.current === token) setLoadError((e as Error).message);
    }
  }, [date, businessId]);
  useEffect(() => {
    void load();
    const refresh = () => {
      if (!saving.current && !document.hidden) void load();
    };
    window.addEventListener('focus', refresh);
    const id = window.setInterval(refresh, 30000);
    return () => {
      sequence.current++;
      window.removeEventListener('focus', refresh);
      window.clearInterval(id);
    };
  }, [load]);

  function clear() {
    setErr('');
    setNotice('');
  }
  function review(next: Review) {
    clear();
    setVoice(false);
    setForm(next);
  }
  async function send({ rpc, params }: Request) {
    if (saving.current) return false;
    let ok = false;
    saving.current = true;
    setBusy(true);
    clear();
    try {
      const { error } = await supabase.rpc(rpc, params);
      if (error) {
        const code = error.message.split(':')[0];
        const key: Record<string, string> = {
          PRICE_CHANGED: 'del.price',
          STALE: 'del.stale',
          BILLED: 'del.billed',
          SIZE_CHANGED: 'fix.size',
          LINKED_PAYMENT: 'fix.linked',
          'Invalid destination': 'fix.noTarget',
        };
        setErr(key[code] ? t('ui.' + key[code]) : error.message);
      } else {
        ok = true;
        setForm(null);
        setNotice(
          t(form?.mode === 'move' ? 'ui.fix.moved' : form?.mode === 'undo' ? 'ui.fix.undone' : 'ui.fix.saved'),
        );
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      await load();
      saving.current = false;
      setBusy(false);
    }
    return ok;
  }
  function skip(r: Row) {
    if (window.confirm(t('ui.del.confirmSkip', { name: r.customers.name })))
      void send({
        rpc: 'save_delivery',
        params: {
          p_delivery: r.id,
          p_version: r.version,
          p_status: 'CUSTOMER_SKIP',
          p_items: [],
          p_message: null,
        },
      });
  }

  async function generate() {
    setBusy(true);
    clear();
    const { data: custs, error } = await supabase
      .from('customers')
      .select('id,assigned_worker,paused_from')
      .eq('business_id', businessId)
      .eq('active', true);
    const { data: plans, error: planError } = await supabase
      .from('customer_product_plans')
      .select('customer_id,product_id,daily_qty,price_paise,products(unit)')
      .eq('business_id', businessId)
      .eq('active', true)
      .lte('start_date', date)
      .or(`end_date.is.null,end_date.gte.${date}`);
    if (error || planError) {
      setErr((error ?? planError)!.message);
      setBusy(false);
      return;
    }
    const withPlan = new Set((plans ?? []).map((p: { customer_id: string }) => p.customer_id));
    const eligible = (custs ?? []).filter(
      (c: { id: string; paused_from: string | null }) =>
        withPlan.has(c.id) && (!c.paused_from || c.paused_from > date),
    );
    if (eligible.length === 0) {
      setErr(t('ui.del.noPlan'));
      setBusy(false);
      return;
    }
    const { data: created, error: e2 } = await supabase
      .from('delivery_records')
      .upsert(
        eligible.map((c: { id: string; assigned_worker: string | null }) => ({
          business_id: businessId,
          customer_id: c.id,
          delivery_date: date,
          worker_id: c.assigned_worker,
        })),
        { onConflict: 'business_id,customer_id,delivery_date', ignoreDuplicates: true },
      )
      .select('id,customer_id'); // existing records are never touched
    if (e2) {
      setErr(e2.message);
      setBusy(false);
      return;
    }
    const items = (created ?? []).flatMap((r: { id: string; customer_id: string }) =>
      (plans ?? [])
        .filter((p: { customer_id: string }) => p.customer_id === r.customer_id)
        .map(
          (p: {
            product_id: string;
            daily_qty: number;
            price_paise: number;
            products: { unit: string } | { unit: string }[];
          }) => ({
            business_id: businessId,
            delivery_id: r.id,
            product_id: p.product_id,
            planned_qty: p.daily_qty,
            actual_qty: 0,
            rate_paise: p.price_paise,
            unit: Array.isArray(p.products) ? p.products[0].unit : p.products.unit,
          }),
        ),
    );
    if (items.length) {
      const { error: e3 } = await supabase.from('delivery_items').insert(items);
      if (e3) setErr(e3.message);
    }
    setBusy(false);
    void load();
  }

  async function wa(r: Row, l: WaLog, kind: 'open' | 'sent') {
    clear();
    try {
      if (kind === 'open') await openWhatsApp(l, r.customers.whatsapp);
      else await markSent(l, session!.user.id);
      void load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  const areas = useMemo(
    () => [...new Set(rows.map((r) => r.customers.area).filter((a): a is string => !!a))].sort(),
    [rows],
  );
  const shown = rows.filter(
    (r) =>
      (!status || r.status === status) &&
      (!area || r.customers.area === area) &&
      r.customers.name.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const due = rows.filter((r) => r.status !== 'PAUSED');
  const done = due.filter((r) => r.status !== 'PENDING').length;
  const pct = due.length ? Math.round((done / due.length) * 100) : 0;
  const items = useMemo(
    () =>
      rows.flatMap((r) =>
        r.delivery_items.map((i) => ({ ...i, delivery_date: date, customer_id: r.customer_id, status: r.status })),
      ),
    [date, rows],
  );
  const locked = handsFree || busy || !ready || !!loadError;
  const today = date === todayIST();
  useEffect(() => {
    if (!today || !rows.length) setHandsFree(false);
  }, [today, rows.length]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t('ui.nav.deliveries')}</h1>
        <button
          className="btn-primary bg-emerald-700"
          disabled={locked || !rows.length}
          onClick={() => {
            clear();
            setVoice(true);
          }}
        >
          <Mic size={19} aria-hidden />
          {t('ui.voice.title')}
        </button>
      </div>
      {ready && today && rows.length > 0 && (
        <HandsFree
          rows={rows}
          date={date}
          plans={plans}
          products={products}
          canEdit={canEdit}
          active={handsFree}
          setActive={setHandsFree}
          busy={busy}
          blocked={!!loadError || voice || !!form}
          send={send}
          clear={clear}
        />
      )}
      <div className="flex items-center gap-2">
        <button
          className="btn-ghost w-12 shrink-0 px-0 text-xl"
          disabled={busy || handsFree}
          aria-label={t('ui.del.prev')}
          onClick={() => setDate(addDays(date, -1))}
        >
          ‹
        </button>
        <input
          type="date"
          className="input min-w-0 flex-1 text-center"
          disabled={busy || handsFree}
          aria-label={longDate(date, lang)}
          value={date}
          onChange={(e) => e.target.value && setDate(e.target.value)}
        />
        <button
          className="btn-ghost w-12 shrink-0 px-0 text-xl"
          disabled={busy || handsFree}
          aria-label={t('ui.del.next')}
          onClick={() => setDate(addDays(date, 1))}
        >
          ›
        </button>
      </div>
      {loadError && (
        <>
          <ErrorBox>{loadError}</ErrorBox>
          <button className="btn-ghost w-full" onClick={() => void load()}>
            {t('ui.daily.retry')}
          </button>
        </>
      )}
      {!ready && !loadError && <p role="status">{t('ui.loading')}</p>}
      {ready && (
        <>
          <DeliveryTotals items={items} products={products} today={today} showMoney={role !== 'worker'} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-32 flex-1">
              <p className="mb-1 text-sm font-medium">{t('ui.del.progress', { done, total: due.length })}</p>
              <div
                className="h-2 overflow-hidden rounded-full bg-neutral-200"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="h-2 bg-brand" style={{ width: pct + '%' }} />
              </div>
            </div>
            <button
              className={rows.length ? 'btn-ghost text-sm' : 'btn-primary w-full'}
              disabled={locked}
              onClick={() => void generate()}
            >
              {t('ui.daily.generate')}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <input
              className="input col-span-2 sm:col-span-1"
              placeholder={t('ui.del.search')}
              aria-label={t('ui.del.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <select
              className="input"
              aria-label={t('ui.del.allStatus')}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">{t('ui.del.allStatus')}</option>
              {['PENDING', 'DELIVERED', 'ABSENT', 'CUSTOMER_SKIP', 'PAUSED', 'NOT_VISITED'].map((s) => (
                <option key={s} value={s}>
                  {t('status.' + s)}
                </option>
              ))}
            </select>
            {areas.length > 0 && (
              <select
                className="input"
                aria-label={t('ui.del.allAreas')}
                value={area}
                onChange={(e) => setArea(e.target.value)}
              >
                <option value="">{t('ui.del.allAreas')}</option>
                {areas.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            )}
          </div>
          {err && !form && <ErrorBox>{err}</ErrorBox>}
          {notice && !handsFree && <InfoBox>{notice}</InfoBox>}
          {!shown.length && (
            <p className="card text-center text-neutral-600">
              {t(rows.length ? 'ui.daily.noMatch' : 'ui.daily.empty')}
            </p>
          )}
          {shown.map((r) => {
            const l = logOf(r),
              validWa = !!normalizePhone(r.customers.whatsapp ?? '');
            const delivered = r.status === 'DELIVERED';
            return (
              <article key={r.id} className="card space-y-2" data-testid="delivery">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold">{r.customers.name}</h2>
                    <p className="text-sm text-neutral-600">
                      {[r.customers.area, r.customers.address].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <StatusBadge status={r.status} />
                </div>
                <a
                  className="inline-flex min-h-[44px] items-center font-medium text-brand-dark underline"
                  href={'tel:' + r.customers.phone}
                >
                  {t('ui.del.phone')} · {formatMobile(r.customers.phone)}
                </a>
                {r.customers.instructions && (
                  <p className="rounded-lg bg-amber-50 p-2 text-sm">{r.customers.instructions}</p>
                )}
                <ul className="space-y-1">
                  {r.delivery_items
                    .filter((i) => (delivered ? i.actual_qty : i.planned_qty) > 0)
                    .map((i) => (
                      <li key={i.id}>
                        {nice(i.products.name)} ·{' '}
                        <b>{formatQtyShort(delivered ? i.actual_qty : i.planned_qty, i.unit, lang)}</b>
                      </li>
                    ))}
                </ul>
                {canEdit(r) && r.status === 'PENDING' && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      className="btn-primary"
                      disabled={locked}
                      onClick={() => review({ mode: 'edit', source: r })}
                    >
                      {t('ui.del.deliver')}
                    </button>
                    <button className="btn-ghost text-blue-800" disabled={locked} onClick={() => skip(r)}>
                      {t('skip')}
                    </button>
                  </div>
                )}
                {canEdit(r) && (delivered || r.status === 'CUSTOMER_SKIP') && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      className="btn-ghost"
                      disabled={locked}
                      onClick={() => review({ mode: 'edit', source: r })}
                    >
                      <Pencil size={16} />
                      {t('ui.del.edit')}
                    </button>
                    <button
                      className="btn-ghost text-red-700"
                      disabled={locked}
                      onClick={() => review({ mode: 'undo', source: r })}
                    >
                      <Undo2 size={16} />
                      {t('ui.fix.undo')}
                    </button>
                    {delivered && (
                      <button
                        className="btn-ghost col-span-2 text-emerald-800"
                        disabled={locked}
                        onClick={() => review({ mode: 'move', source: r })}
                      >
                        <ArrowRightLeft size={17} />
                        {t('ui.fix.move')}
                      </button>
                    )}
                  </div>
                )}
                {delivered && l && (
                  <div className="space-y-2 border-t border-neutral-200 pt-3">
                    <p className="text-sm text-neutral-600">{t('ui.del.waReady')}</p>
                    <WaPreview message={l.message} demo={isDemoRecipient(r.demo_batch_id, r.customers.whatsapp)} />
                    {l.status === 'SENT' ? (
                      <p className="font-medium text-brand-dark">{t('ui.del.sentOk')}</p>
                    ) : (
                      <div className="grid gap-2">
                        <button
                          className="btn-primary w-full"
                          disabled={busy || !validWa || isDemoRecipient(r.demo_batch_id, r.customers.whatsapp)}
                          onClick={() => void wa(r, l, 'open')}
                        >
                          {t('sendWa')}
                        </button>
                        {l.status === 'OPENED' && (
                          <button className="btn-ghost w-full" onClick={() => void wa(r, l, 'sent')}>
                            {t('markSent')}
                          </button>
                        )}
                        {!validWa && <p className="text-sm text-red-700">{t('noWa')}</p>}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </>
      )}
      {voice && (
        <VoiceEntry
          rows={rows}
          products={products}
          date={date}
          canEdit={canEdit}
          close={() => setVoice(false)}
          review={(source, spoken) => review({ mode: 'edit', source, spoken })}
        />
      )}
      {form && (
        <DeliveryReview
          form={form}
          date={date}
          products={products}
          plans={plans}
          busy={busy}
          error={loadError || err}
          stale={
            !!loadError ||
            !rows.some((r) => r.id === form.source.id && r.version === form.source.version && canEdit(r))
          }
          close={() => {
            setForm(null);
            clear();
          }}
          send={(request) => void send(request)}
          targets={rows.filter(
            (r) => eligible(r, date) && canEdit(r) && r.demo_batch_id === form.source.demo_batch_id,
          )}
        />
      )}
    </div>
  );
}
