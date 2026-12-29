import { utterance } from '../lib/utterance';
import { closestNames, parseOrder, hasProduct } from '../lib/voice';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mic, Square, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { autoDelivery, type Catalogue } from '../lib/autoDelivery';
import { speechEngine, locales, type Recognition } from '../lib/speech';
import { todayIST } from '../lib/supabase';
import { formatQtyShort, uiLang } from '../lib/ui';
import { nice } from '../lib/deliveryRows';
import { money } from './DeliveryTotals';
import type { Request } from './DeliveryReview';

type Props = Catalogue & {
  active: boolean;
  setActive: (on: boolean) => void;
  blocked: boolean;
  busy: boolean;
  clear: () => void;
  send: (req: Request) => Promise<boolean>;
};
type Receipt = { id: string; version: number; label: string };
export default function HandsFree(props: Props) {
  const { t, i18n } = useTranslation();
  const [locale, setLocale] = useState(uiLang(i18n.language) + '-IN');
  const [issue, setIssue] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [count, setCount] = useState(0);
  const [heard, setHeard] = useState('');
  const latest = useRef(props);
  const session = useRef(0),
    engine = useRef<Recognition | null>(null);
  const retry = useRef<number | undefined>(undefined);
  const queue = useRef<string[]>([]),
    writing = useRef(false);
  const completed = useRef(new Set<string>());
  const buffer = useRef<ReturnType<typeof utterance> | null>(null);
  const Speech = speechEngine();
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [assembling, setAssembling] = useState(false);
  function release() {
    buffer.current?.cancel();
    buffer.current = null;
    session.current++;
    queue.current = [];
    window.clearTimeout(retry.current);
    const old = engine.current;
    engine.current = null;
    try {
      old?.abort();
    } catch {
      /* already closed */
    }
  }
  function stop(reason = '') {
    release();
    setAssembling(false);
    latest.current.setActive(false);
    setIssue(reason);
  }
  useLayoutEffect(() => () => release(), []);
  useEffect(() => {
    if (!props.active) return;
    if (props.blocked) {
      stop('paused');
      return;
    }
    const hide = () => {
      if (document.hidden) stop('paused');
    };
    const leave = () => stop('paused');
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', leave);
    };
  }, [props.active, props.blocked]);

  async function processCommands(id: number) {
    if (writing.current) return;
    writing.current = true;
    try {
      while (queue.current.length && id === session.current) {
        const ctx = latest.current;
        if (document.hidden || ctx.blocked || todayIST() !== ctx.date) {
          stop('paused');
          return;
        }
        const raw = queue.current.shift()!;
        setHeard(raw);
        const match = autoDelivery(raw, ctx);
        if (typeof match === 'string') {
          setIssue(match);
          continue;
        }
        const { row, product, qty, amount, params } = match;
        if (completed.current.has(row.id)) {
          setIssue('blocked');
          continue;
        }
        setIssue('');
        const ok = await ctx.send({ rpc: 'save_delivery', params });
        if (!ok) {
          if (id === session.current) stop('check');
          return;
        }
        completed.current.add(row.id);
        const label = [
          row.customers.name,
          nice(product.name),
          formatQtyShort(qty, product.unit, uiLang(i18n.language)),
          money(amount),
        ].join(' · ');
        setReceipt({ id: row.id, version: row.version + 1, label });
        setCount((n) => n + 1);
        // Let the refreshed delivery list render before resolving another utterance.
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
    } catch {
      if (id === session.current) stop('check');
    } finally {
      writing.current = false;
    }
  }
  function start() {
    if (!Speech || engine.current || props.busy || writing.current || props.blocked || document.hidden) return;
    const id = ++session.current;
    props.clear();
    setIssue('');
    setHeard('');
    setReceipt(null);
    setCount(0);
    completed.current.clear();
    props.setActive(true);
    setAssembling(false);
    const phrases = utterance({
      complete(text) {
        const cmd = parseOrder(text, latest.current.products);
        return !!cmd && hasProduct(cmd);
      },
      preview(text) {
        setHeard(text);
        setIssue('');
        setAssembling(true);
      },
      finish(text, unclear) {
        if (id !== session.current || document.hidden) return;
        setAssembling(false);
        setHeard(text);
        if (unclear) {
          setIssue('unclear');
          return;
        }
        if (queue.current.length >= 8) {
          stop('check');
          return;
        }
        queue.current.push(text);
        void processCommands(id);
      },
    });
    buffer.current = phrases;
    let rapidEnds = 0;
    function listen() {
      if (id !== session.current || !Speech) return;
      if (document.hidden || latest.current.blocked || todayIST() !== latest.current.date) {
        stop('paused');
        return;
      }
      try {
        const rec = new Speech();
        engine.current = rec;
        rec.continuous = true;
        phrases.restart();
        rec.interimResults = true;
        rec.lang = locale;
        rec.maxAlternatives = 1;
        let next = 0;
        const began = Date.now();
        rec.onresult = (e) => {
          if (engine.current !== rec || id !== session.current || document.hidden) return;
          next++;
          phrases.result(e);
        };
        rec.onerror = (e) => {
          if (rec !== engine.current || e.error === 'no-speech') return;
          stop(['not-allowed', 'service-not-allowed'].includes(e.error) ? 'denied' : 'paused');
        };
        rec.onend = () => {
          if (rec !== engine.current || session.current !== id) return;
          engine.current = null;
          rapidEnds = Date.now() - began < 1500 && !next ? rapidEnds + 1 : 0;
          if (rapidEnds > 2) {
            stop('paused');
            return;
          }
          retry.current = window.setTimeout(listen, 150);
        };
        rec.start();
      } catch {
        stop('paused');
      }
    }
    listen();
  }
  async function undo() {
    if (!receipt || props.busy || writing.current) return;
    stop();
    const ok = await props.send({
      rpc: 'correct_delivery',
      params: { p_source: receipt.id, p_version: receipt.version },
    });
    if (ok) {
      setReceipt(null);
      setHeard('');
      setCount((n) => Math.max(0, n - 1));
    } else setIssue('check');
  }
  if (!Speech) return null;
  const failed = ['missing', 'name'].includes(issue) ? parseOrder(heard, props.products) : null;
  const suggestions = failed ? closestNames(props.rows, failed.name).rows.filter(props.canEdit).slice(0, 3) : [];
  const undoable =
    receipt &&
    props.rows.some((r) => r.id === receipt.id && r.status === 'DELIVERED' && r.version === receipt.version);
  return (
    <section
      className={
        'space-y-2 rounded-xl border p-3 ' +
        (props.active ? 'border-emerald-600 bg-emerald-50' : 'border-neutral-200 bg-white')
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        {!props.active && (
          <select
            className="input min-w-0 flex-1 basis-24"
            aria-label={t('ui.auto.language')}
            disabled={props.busy}
            value={locale}
            onChange={(e) => setLocale(e.target.value)}
          >
            {locales.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        )}
        {props.active && <strong className="flex-1 text-emerald-900">{t('ui.auto.running', { n: count })}</strong>}
        <button
          className={props.active ? 'btn bg-red-700 text-white' : 'btn-primary bg-emerald-800'}
          disabled={!props.active && (props.busy || props.blocked)}
          onClick={() => (props.active ? stop() : start())}
        >
          {props.active ? <Square size={16} /> : <Mic size={16} />}
          {t(props.active ? 'ui.auto.stop' : 'ui.auto.start')}
        </button>
      </div>
      <p className="text-sm text-neutral-700">{t(props.active ? 'ui.auto.hint' : 'ui.auto.detail')}</p>
      {!props.active && <p className="text-sm">{t('ui.auto.mix')}</p>}
      <div aria-live="polite" className="space-y-1 text-sm">
        {assembling && <p>{t('ui.auto.collecting')}</p>}
        {heard && <p>“{heard}”</p>}
        {props.active && props.busy && <p>{t('ui.auto.saving')}</p>}
        {issue && (
          <p className="font-medium text-amber-900">
            {t(issue === 'denied' ? 'ui.voice.denied' : 'ui.auto.' + issue)}
          </p>
        )}
        {suggestions.length > 0 && (
          <p>
            {t('ui.auto.closest')} · {suggestions.map((r) => r.customers.name).join(' / ')}
          </p>
        )}
        {undoable && receipt && (
          <div className="flex flex-wrap items-center justify-between gap-1 border-t pt-2">
            <strong className="text-emerald-900">✓ {receipt.label}</strong>
            <button className="btn-ghost text-sm text-red-700" disabled={props.busy} onClick={() => void undo()}>
              <Undo2 size={16} />
              {t('ui.auto.undo')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
