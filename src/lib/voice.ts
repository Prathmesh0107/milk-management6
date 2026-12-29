import { nameLetters, letterEdits, sameWord, sameName } from './scriptMatch.ts';
import type { Line, Product } from './delivery.ts';

// One stop and one item per utterance. Review and hands-free modes share the same quantity rules.
export interface Command {
  usual?: boolean;
  name: string;
  product: string;
  qty: number;
  unit: 'packet' | 'ml';
}
const numbers = new Map<string, number>();
for (const [n, words] of [
  [0.5, 'half aadha aadhi ardha अर्धा अर्धे आधा आधी'],
  [1, 'one ek एक वन'],
  [1.5, 'dedh deed डेढ़ डेढ दीड'],
  [2, 'two do don doh दो दोन टू'],
  [2.5, 'dhai adich ढाई अडीच'],
  [3, 'three teen tin तीन थ्री'],
  [4, 'four char chaar चार फोर'],
  [5, 'five paanch pach पांच पाच फाइव'],
  [6, 'six chhe saha छह छः सहा'],
  [7, 'seven saat सात'],
  [8, 'eight aath आठ'],
  [9, 'nine nau नऊ नौ'],
  [10, 'ten das daha दस दहा'],
] as const)
  for (const w of words.split(' ')) numbers.set(w, n);

const norm = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[\u200c\u200d“”"]/g, '')
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
    .replace(/[,!?।:]/g, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
const units = new Map<string, number>();
for (const [n, words] of [
  [
    0,
    'packet packets pocket pockets packetes paket pakit pakite pakete packetts packetche pishvi pishvya pkt pkts pack packs pouch pouches पैकेट पैकेट्स पाकेट पॅक पाउच पॅकेट पॅकेट्स पॅकेट्स् पॅकेट्सची पॉकेट पॅकेट्सचे पॅकेट्सचा पाकीट पाकिटे पॅकेटं पाकीटं पिशवी पिशव्या',
  ],
  [1, 'ml mls milliliter milliliters millilitre millilitres मिली मिलि एमएल'],
  [
    1000,
    'l lt ltr ltrs liter liters litre litres litar leeter litters लिटर लीटर लिटरचे लीटरचा लिटरचा लिटरचं लिटऱ लिटर्स लीटर्स',
  ],
] as const)
  for (const w of words.split(' ')) units.set(w, n);

export function parseCommand(raw: string): Command | null {
  if (raw.length > 240 || /[-−+\/]|\d,\d/.test(raw)) return null;
  const delivered = norm(raw).match(
    /^(.+?) (?:delivered|deliver done|delivery done|डिलिव्हर्ड|डिलिवर्ड|डिलिवर झाले|डिलिव्हरी झाली|डिलिव्हरी दिली|दूध दिले आहे|दूध दिलंय|दिलंय|दूध दिलेले आहे|दिया है|दे दिया है|डिलिव्हर केले|दूध दिलं|दूध दिले|दिलं|दिले|दिला|दिली|दिया|दे दिया|दूध दिया|dila|dile|dila ahe|dilay|de diya)$/,
  );
  if (delivered && !delivered[1].split(' ').some((w) => units.has(w))) {
    const name = delivered[1].replace(/ (?:ला|को|la|ko)$/, '');
    if (
      /(?:^| )(?:not|no|cancel|skip|nahi|nako|mat|नको|नहीं|नाही|मत)(?: |$)|[0-9]/.test(name) ||
      name.split(' ').some((w) => units.has(w) || numbers.has(w))
    )
      return null;
    return { name, product: '', usual: true, qty: 0, unit: 'packet' };
  }
  const words = norm(raw)
    .replace(/^(?:please |प्लीज |कृपया )/, '')
    .replace(
      /(?: (?:delivered|डिलिव्हर्ड|दिलं|दिले|दिया|please|प्लीज|द्या|द्या ना|दे दो|देना|दे दीजिए|दे द्या|द्या हो|द्या सर|द्या प्लीज|दे|dya|de do|de dena|dena|de dya|de|give|deliver|add karo|कर दो|नोंद करा))+$/,
      '',
    )
    .replace(/(?:^| )(?:एम एल|m l)(?= |$)/g, ' ml')
    .replace(/(\d+) (?:point|पॉइंट|पॉईंट) (\d+) /g, '$1.$2 ')
    .replace(/(\d)(?=[a-z\u0900-\u097f])/g, '$1 ')
    .split(' ');
  const positions = words.flatMap((w, i) => (units.has(w) ? [i] : []));
  if (positions.length !== 1) return null;
  const i = positions[0],
    token = words[i - 1];
  if (i < 2) return null;
  const n = numbers.get(token) ?? (/^(?:\d+|\d*\.\d{1,3})$/.test(token) ? Number(token) : NaN);
  const factor = units.get(words[i])!;
  const qty = Math.round(n * (factor || 1));
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty / (factor || 1) !== n) return null;
  const name = words
    .slice(0, i - 1)
    .join(' ')
    .replace(/^(give |deliver to )/, '')
    .replace(/ (ko|la|को|ला|sathi|साठी|ke liye|के लिए)$/, '');
  const product = words
    .slice(i + 1)
    .join(' ')
    .replace(/ (dya|do|द्या|दो)$/, '');
  if (
    !name ||
    /\d/.test(name + ' ' + product) ||
    /(?:^| )(?:minus|negative|no|cancel|skip|not|nahi|nako|mat|नको|नहीं|नाही|मत|माइनस)(?: |$)/.test(
      name + ' ' + product,
    )
  )
    return null;
  // Do not interpret "twenty two" as two or ignore a second customer's order.
  if (
    name
      .split(' ')
      .some(
        (w) =>
          numbers.has(w) ||
          /^(eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|hundred|point|and)$/.test(
            w,
          ),
      ) ||
    product.split(' ').some((w) => numbers.has(w))
  )
    return null;
  return { name, product, qty, unit: factor ? 'ml' : 'packet' };
}

// Latin and Devanagari spellings may differ. A phonetic suggestion always
// requires choosing the customer, even when it is the only suggestion.
const consonants: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  च: 'ch',
  छ: 'ch',
  ज: 'j',
  झ: 'jh',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'ph',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  ळ: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  'ं': 'n',
};
const soundKey = (s: string) =>
  [...norm(s)]
    .map((c) => consonants[c] ?? c)
    .join('')
    .replace(/w/g, 'v')
    .replace(/[^b-df-hj-np-tv-z]/g, '')
    .replace(/(.)\1+/g, '$1');
// Allow one missing consonant in a longer full name, as a suggestion only.
function similarKey(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) !== 1) return false;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) ++i;
  return short.slice(i) === long.slice(i + 1);
}
export function nameMatch(name: string, spoken: string): 'exact' | 'suggestion' | 'none' {
  if (norm(name) === norm(spoken)) return 'exact';
  if (directName(name, spoken)) return 'suggestion';
  const key = soundKey(spoken);
  if (
    norm(name).startsWith(norm(spoken) + ' ') ||
    (key.length >= 2 && [name, ...name.split(' ')].some((n) => similarKey(soundKey(n), key)))
  )
    return 'suggestion';
  return 'none';
}

function terms(s: string) {
  return norm(s)
    .replace(/(^| )(?:mashi|mhashi|mhaishi|maishi) ?ch(?:a|e|i)?(?= |$)/g, '$1buffalo')
    .replace(/(^| )(?:म्हशी|म्हैशी|मशी|माशी) ?(?:चं|चे|च|चा|ची)(?= |$)/g, '$1buffalo')
    .split(' ')
    .map((w) => {
      if (/^(?:varna|warana|varana|वारणा|वरणा)$/.test(w)) return 'varna';
      if (/^(?:gokul|gokool|गोकुळ|गोकुल)$/.test(w)) return 'gokul';
      if (/^(?:hutatma|hutatama|हुतात्मा)$/.test(w)) return 'hutatma';
      w = w.replace(/(हुतात्मा|गोकुळ|गोकुल|वारणा)(?:चं|चे|चा|ची)$/, '$1');
      if (/^(cow|cows|काऊ|काउ|कौ|gai|gaay|gay|gayicha|gaayicha|गाय|गायीचे|गाईचे|गायीचं|गाईचं|गायचे|गायचं)$/.test(w))
        return 'cow';
      if (
        /^(buffalo|bufflow|buffaloow|bufflo|buffalow|bufalo|बफेलो|बफॅलो|बफेलोचा|भैंस|भैस|bhains|bhais|mhais|mhashi|म्हैस|म्हशी|म्हैशी)$/.test(
          w,
        )
      )
        return 'buffalo';
      if (
        /^(दूध|दुध|मिल्क|मिलक|मिल्कचा|doodh|dudh|dood|dudhh|milk|ka|ki|ke|cha|che|chi|का|की|के|of|चे|चं|चा|ची|demo)$/.test(
          w,
        )
      )
        return '';
      return w;
    })
    .filter(Boolean);
}
export function productMatches(p: Product, spoken: string) {
  const want = terms(spoken.replace(/['’]s\b/g, ''));
  const have = terms([p.brand, p.name, p.category].filter(Boolean).join(' '));
  return want.length > 0 && want.every((x) => have.some((word) => sameWord(word, x)));
}
export function voiceLine(command: Command, product: Product): Line | null {
  if (!product.active || !Number.isSafeInteger(command.qty) || command.qty <= 0) return null;
  let qty = command.qty;
  if (command.unit === 'packet' && product.unit !== 'packet') return null;
  if (command.unit === 'ml' && product.unit === 'packet') {
    if (!product.packet_ml || qty % product.packet_ml !== 0) return null;
    qty /= product.packet_ml;
  }
  if (qty > 99999) return null;
  return { product_id: product.id, qty: String(product.unit === 'ml' ? qty / 1000 : qty) };
}

// Keep spelling variants separate from approximate suggestions. The surname
// substitution requires every preceding word and is checked for collisions.
function voiceName(s: string) {
  return s
    .split(' ')
    .map((w) => {
      if (['शीतल', 'शितल', 'sheetal', 'shital'].includes(w)) return 'shital';
      if (['सावंत', 'sawant', 'savant'].includes(w)) return 'sawant';
      return w;
    })
    .join(' ');
}
function sameSpokenName(full: string, heard: string) {
  const a = voiceName(full),
    b = voiceName(heard);
  if (sameName(a, b)) return true;
  const surname = / (?:raut|rawat|राऊत|राउत|रावत)$/;
  return surname.test(a) && surname.test(b) && sameName(a.replace(surname, ''), b.replace(surname, ''));
}

export function directName(name: string, spoken: string) {
  const full = norm(name);
  const heard = norm(spoken);
  const forms = [heard];
  if (/[\u0900-\u097f](?:ला|साठी)$/.test(heard)) forms.push(heard.replace(/(?:ला|साठी)$/, ''));
  return forms.some((n) => sameSpokenName(full, n));
}

// Parse the normal order first. To support "Yogesh ko Hutatma milk do litre",
// move the product prefix only if it matches the actual catalogue.
export function parseOrder(raw: string, products: Product[]) {
  const parsed = parseCommand(raw);
  if (!parsed) return null;
  const words = parsed.name.split(' ');
  if (parsed.usual || hasProduct(parsed) || words.length < 2) return parsed;
  for (let i = 1; i < words.length; i++) {
    const before = words.slice(i).join(' ');
    if (!terms(before).length) continue;
    const product = [before, parsed.product].filter(Boolean).join(' ');
    if (products.some((p) => p.active && productMatches(p, product))) {
      const name = words
        .slice(0, i)
        .join(' ')
        .replace(/ (ko|la|को|ला|sathi|साठी|ke liye|के लिए)$/, '');
      return { ...parsed, name, product };
    }
  }
  return parsed;
}
export function hasProduct(command: Command) {
  return terms(command.product).length > 0;
}

// A quantity with no brand uses the single scheduled product.
export function genericMilk(c: Command) {
  return c.product === '' || /^(?:milk|दूध|दुध|मिल्क|मिलक|doodh|dudh|dood|dudhh)$/.test(norm(c.product));
}
export function singlePlanned(items: { planned_qty: number; product_id: string }[]) {
  const ids = new Set(items.filter((i) => i.planned_qty > 0).map((i) => i.product_id));
  return ids.size === 1 ? [...ids][0] : undefined;
}

// Compare all words in order. More distant names can appear as suggestions
// but cannot trigger an automatic save. Do not filter by delivery status here.
type NamedStop = { customers: { name: string } };
export function closestNames<T extends NamedStop>(rows: T[], heard: string) {
  const spoken = voiceName(norm(heard)).split(' ');
  const ranked: { row: T; distance: number; safe: boolean }[] = [];
  for (const row of rows) {
    const name = row.customers.name;
    if (directName(name, heard)) {
      ranked.push({ row, distance: 0, safe: true });
      continue;
    }
    const stored = voiceName(norm(name)).split(' ');
    if (spoken.length !== stored.length || spoken.length < 2) continue;
    let distance = 0,
      letters = 0,
      safe = true;
    for (let i = 0; i < stored.length; i++) {
      const a = nameLetters(stored[i]),
        b = nameLetters(spoken[i]);
      const n = Math.min(a.length, b.length);
      letters += n;
      if (sameWord(stored[i], spoken[i])) continue;
      if (!/^[a-z]+$/.test(a) || !/^[a-z]+$/.test(b)) {
        distance = Infinity;
        break;
      }
      const d = letterEdits(a, b);
      if (a[0] !== b[0] || n < 4 || d > (n >= 8 ? 2 : 1)) safe = false;
      distance += d;
      if (distance > 3) break;
    }
    if (distance <= 3 && distance <= letters * 0.32)
      ranked.push({ row, distance, safe: safe && distance <= (letters >= 11 ? 2 : 1) });
  }
  ranked.sort((a, b) => a.distance - b.distance);
  const best = ranked[0],
    next = ranked[1];
  const tied =
    !!next && (next.distance === best.distance || (best.distance > 0 && next.distance - best.distance <= 1));
  return { rows: ranked.map((r) => r.row), winner: best?.safe && !tied ? best.row : undefined, tied };
}
export function useDailyQuantity(
  command: Command,
  items: { planned_qty: number; unit: 'ml' | 'packet'; product_id: string }[],
) {
  if (!command.usual) return command;
  const item = items.find((i) => i.planned_qty > 0);
  return item && singlePlanned(items) ? { ...command, qty: item.planned_qty, unit: item.unit } : command;
}
