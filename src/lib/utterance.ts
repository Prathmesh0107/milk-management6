import type { Recognition } from './speech.ts';
import { parseCommand } from './voice.ts';

type Event = Parameters<Recognition['onresult']>[0];
type Hooks = {
  complete: (s: string) => boolean;
  preview: (text: string) => void;
  finish: (text: string, unclear: boolean) => void;
};
const clean = (s: string) =>
  s
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/[.,!?।]+$/u, '');
export function joinSpeech(previous: string, addition: string) {
  const a = previous.trim(),
    b = addition.trim();
  if (!a || !b) return a || b;
  const x = clean(a),
    y = clean(b);
  if (y === x || x.endsWith(' ' + y)) return a;
  if (y.startsWith(x + ' ')) return b;
  // Some mobile engines repeat the last few words of the preceding phrase.
  const left = x.split(' '),
    right = y.split(' ');
  for (let n = Math.min(left.length, right.length); n > 0; n--) {
    if (left.slice(-n).join(' ') === right.slice(0, n).join(' ')) {
      return [a, b.split(/\s+/).slice(n).join(' ')].join(' ').trim();
    }
  }
  return a + ' ' + b;
}

// One instance per user-started listening session, across recognition restarts.
// Final results accumulate, interim results only replace the on-screen preview.
export function utterance(hooks: Hooks) {
  let pending = '',
    draft = '',
    unclear = false,
    closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seen: string[] = [];
  function reset() {
    clearTimeout(timer);
    pending = '';
    draft = '';
    unclear = false;
  }
  function flush() {
    const text = pending,
      uncertain = unclear;
    reset();
    if (text && !closed) hooks.finish(text, uncertain);
  }
  function schedule() {
    clearTimeout(timer);
    if (closed) return;
    if (draft) {
      timer = setTimeout(() => {
        if (closed) return;
        const text = joinSpeech(pending, draft);
        reset();
        hooks.finish(text, true);
      }, 4500);
    } else if (pending) {
      const command = parseCommand(pending);
      // Leave room for a trailing brand on short quantity orders.
      timer = setTimeout(flush, command?.usual ? 350 : hooks.complete(pending) ? 480 : command ? 1050 : 2700);
    }
  }
  function accept(text: string, confidence?: number) {
    if (!text || closed) return;
    const joined = joinSpeech(pending, text);
    if (
      pending &&
      joined !== pending &&
      parseCommand(text) &&
      parseCommand(pending) &&
      !clean(text).startsWith(clean(pending) + ' ')
    ) {
      // Two complete commands can arrive in a single browser event.
      flush();
      if (closed) return;
    }
    const prev = pending;
    pending = joinSpeech(prev, text);
    if (prev && clean(text).startsWith(clean(prev) + ' ')) unclear = false;
    if (confidence !== undefined && confidence > 0 && confidence < 0.7) unclear = true;
  }
  function result(e: Event) {
    if (closed) return;
    const rows = Array.from(e.results);
    // Standard engines send a growing array. Some phones reset to index zero
    // for each new phrase, even with continuous recognition enabled.
    if (
      rows.length < seen.length ||
      (rows.length === 1 && seen.length === 1 && clean(rows[0][0].transcript) !== seen[0])
    )
      seen = [];
    draft = '';
    for (let i = 0; i < rows.length && !closed; i++) {
      const item = rows[i],
        text = item[0].transcript.trim();
      if (!item.isFinal) {
        draft = joinSpeech(draft, text);
        continue;
      }
      if (i < seen.length) continue;
      seen[i] = clean(text);
      accept(text, item[0].confidence);
    }
    if (!closed && (pending || draft)) {
      hooks.preview(joinSpeech(pending, draft));
      schedule();
    }
  }
  return {
    result,
    restart() {
      seen = [];
    },
    cancel() {
      closed = true;
      reset();
    },
    hasText() {
      return !!(pending || draft);
    },
  };
}
