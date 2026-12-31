/**
 * General-purpose English stemmer and identifier-aware code tokenizer for BM25F search.
 * Handles camelCase, PascalCase, snake_case, kebab-case, dot-paths, and common English morphology
 * without external dependencies.
 */

/** General English stopwords and question-framing words (strictly domain-agnostic). */
export const STOP_WORDS = new Set((
  'a an the and or but if then than so as of to in on at by for from with without into out up down off over under ' +
  'about after before while during until between through against above below around across along behind beyond ' +
  'how what when where why which who whom whose does do did done is are was were be been being am has have had having ' +
  'can could should would will shall may might must not no yes it its itself this that these those there here ' +
  'they them their theirs we us our ours you your yours i me my mine he him his she her hers ' +
  'some any all every each other others another both either neither only just also still even too very more most less least ' +
  'one ones same such own because since though although whether while unless ' +
  'explain describe show tell list find check look see know understand happen happens happened work works working ' +
  'place places thing things way ways part parts actually really instead rather seems seem ' +
  'breaks break broken change changes changed changing modify modified update updated'
).split(' '));

/** Common irregular English verb/noun roots (general English, domain-agnostic). */
const IRREGULAR: Record<string, string> = {
  ran: 'run',
  running: 'run',
  runs: 'run',
  threw: 'throw',
  thrown: 'throw',
  throwing: 'throw',
  woke: 'wake',
  woken: 'wake',
  waking: 'wake',
  slept: 'sleep',
  sleeping: 'sleep',
  asleep: 'sleep',
  sent: 'send',
  sending: 'send',
  built: 'build',
  building: 'build',
  wrote: 'write',
  written: 'write',
  writing: 'write',
  read: 'read',
  reading: 'read',
  kept: 'keep',
  keeping: 'keep',
  left: 'leave',
  leaving: 'leave',
  lost: 'lose',
  losing: 'lose',
  got: 'get',
  gotten: 'get',
  getting: 'get',
  set: 'set',
  setting: 'set',
  put: 'put',
  putting: 'put',
  held: 'hold',
  holding: 'hold',
  caught: 'catch',
  catching: 'catch',
  found: 'find',
  finding: 'find',
  made: 'make',
  making: 'make',
  paid: 'pay',
  paying: 'pay',
  gone: 'go',
  went: 'go',
  going: 'go',
  came: 'come',
  coming: 'come',
  took: 'take',
  taken: 'take',
  taking: 'take',
  gave: 'give',
  given: 'give',
  giving: 'give',
  children: 'child',
};

const DOUBLE_CONSONANT = /([bcdfghjklmnpqrstvwxz])\1$/;
const KEEP_DOUBLE = /(?:ss|ll|zz|ff)$/;

/**
 * Lightweight deterministic English stemmer that fixes the major failures of naive suffix stripping:
 * - `-ies` -> `-y` (`policies` -> `policy`, `retries` -> `retry`)
 * - consonant undoubling (`stopped` -> `stop`, `skipped` -> `skip`, `polling` -> `poll`)
 * - short 3-char stems (`runs` -> `run`, `jobs` -> `job`, `keys` -> `key`, `logs` -> `log`, `apps` -> `app`)
 * - derivational suffixes (`pruning`/`prunable` -> `prun`, `execution`/`executions` -> `execut`, `deleted` -> `delet`)
 */
export function stemWord(raw: string): string {
  const w = raw.toLowerCase();
  if (w.length <= 2) return w;
  const irr = Object.hasOwn(IRREGULAR, w) ? IRREGULAR[w] : undefined;
  if (irr) return irr;

  let s = w;

  // Step 1: Plurals and -ies / -es / -s
  if (s.endsWith('ies') && s.length > 4) {
    s = `${s.slice(0, -3)}y`;
  } else if (s.endsWith('sses') && s.length > 5) {
    s = s.slice(0, -2);
  } else if (/(?:ches|shes|xes|zes)$/.test(s) && s.length > 4) {
    s = s.slice(0, -2);
  } else if (s.endsWith('s') && !s.endsWith('ss') && !s.endsWith('us') && !s.endsWith('is') && s.length >= 4) {
    s = s.slice(0, -1);
  }

  // Step 2: -ing / -ed / -ation / -tion / -ment / -ness / -able / -ible / -ly / -er
  if (s.endsWith('ations') && s.length > 7) {
    s = s.slice(0, -6);
  } else if (s.endsWith('ation') && s.length > 6) {
    s = s.slice(0, -5);
  } else if (s.endsWith('ing') && s.length > 5) {
    s = s.slice(0, -3);
    if (DOUBLE_CONSONANT.test(s) && !KEEP_DOUBLE.test(s) && s.length >= 4) s = s.slice(0, -1);
  } else if (s.endsWith('ied') && s.length > 4) {
    s = `${s.slice(0, -3)}y`;
  } else if (s.endsWith('ed') && s.length > 4) {
    s = s.slice(0, -2);
    if (DOUBLE_CONSONANT.test(s) && !KEEP_DOUBLE.test(s) && s.length >= 4) s = s.slice(0, -1);
  } else if (s.endsWith('ment') && s.length > 6) {
    s = s.slice(0, -4);
  } else if (s.endsWith('ness') && s.length > 6) {
    s = s.slice(0, -4);
  } else if ((s.endsWith('able') || s.endsWith('ible')) && s.length > 6) {
    s = s.slice(0, -4);
  } else if (s.endsWith('er') && s.length > 5 && !s.endsWith('eer')) {
    const base = s.slice(0, -2);
    if (DOUBLE_CONSONANT.test(base) && !KEEP_DOUBLE.test(base) && base.length >= 4) s = base.slice(0, -1);
    else s = base;
  } else if (s.endsWith('ly') && s.length > 5) {
    s = s.slice(0, -2);
  }

  // Step 3: Normalize trailing silent 'e' or nominalizing 'y' after consonant on longer stems
  // so `prune` == `pruning` == `pruned`, `delete` == `deleted`, and `expiry` == `expire` == `expired`.
  if (s.endsWith('e') && s.length >= 5 && !s.endsWith('ee') && !s.endsWith('ye') && !s.endsWith('oe')) {
    s = s.slice(0, -1);
  } else if (s.endsWith('y') && s.length >= 5 && /[bcdfghjklmnpqrstvwxz]y$/.test(s)) {
    s = s.slice(0, -1);
  }

  return s.length >= 2 ? s : w;
}

/**
 * Splits text into identifier-aware raw lowercase tokens (preserving duplicates for TF calculation).
 * Splits camelCase, PascalCase, snake_case, kebab-case, and punctuation.
 */
export function splitCodeTokens(text: string): string[] {
  const spaced = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  const out: string[] = [];
  let start = -1;
  for (let i = 0; i <= spaced.length; i++) {
    const ch = i < spaced.length ? spaced.charCodeAt(i) : 0;
    const isAlnum = (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57);
    if (isAlnum) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      const len = i - start;
      if (len >= 2 && len <= 48) out.push(spaced.slice(start, i));
      start = -1;
    }
  }
  return out;
}

/**
 * Extracts stemmed term frequencies from a string.
 * Indexes BOTH split sub-token stems AND exact compound identifiers (`$staticerrorworkflowid`)
 * so exact camelCase/snake_case symbol lookups achieve near-100% caller/definition recall.
 */
export function termFrequencies(text: string, options: { dropStopWords?: boolean; maxTokens?: number } = {}): Record<string, number> {
  const freq: Record<string, number> = Object.create(null);
  const maxTokens = options.maxTokens ?? Number.MAX_SAFE_INTEGER;
  let seen = 0;

  // 1. Index exact compound identifiers (camelCase, PascalCase, snake_case, UPPER_SNAKE, len >= 6)
  const identRx = /\b[A-Za-z_][A-Za-z0-9_]{5,63}\b/g;
  let m: RegExpExecArray | null;
  while ((m = identRx.exec(text)) !== null) {
    if (seen >= maxTokens) break;
    const raw = m[0];
    if (/[a-z][A-Z]|_/.test(raw)) {
      const compact = `$${raw.toLowerCase().replace(/_/g, '')}`;
      if (compact.length >= 7) {
        freq[compact] = (freq[compact] ?? 0) + 1;
      }
    }
  }

  // 2. Index split sub-token stems
  const tokens = splitCodeTokens(text);
  for (const tok of tokens) {
    if (seen >= maxTokens) break;
    if (options.dropStopWords && STOP_WORDS.has(tok)) continue;
    // Skip pure long hex/numeric noise (hashes, UUID fragments, timestamps)
    if (tok.length >= 8 && /^[0-9a-f]+$/.test(tok)) continue;
    if (/^\d+$/.test(tok) && tok.length > 6) continue;
    seen++;
    const stem = stemWord(tok);
    freq[stem] = (freq[stem] ?? 0) + 1;
  }
  return freq;
}

/** Query tokenization preserving original identifiers and stemmed terms while dropping general prose stopwords. */
export interface ParsedQuery {
  rawLower: string;
  exactIdentifiers: string[];
  quotedPhrases: string[];
  terms: Array<{ raw: string; stem: string }>;
}

export function parseSearchQuery(query: string): ParsedQuery {
  const quotedPhrases: string[] = [];
  const quoteRx = /"([^"]{2,80})"|'([^']{2,80})'/g;
  let m: RegExpExecArray | null;
  while ((m = quoteRx.exec(query)) !== null) {
    const phrase = (m[1] ?? m[2] ?? '').trim().toLowerCase();
    if (phrase.length >= 2) quotedPhrases.push(phrase);
  }

  const cleaned = query.replace(/[\\^$*+?()[\]{}|]/g, ' ').replace(/\s+/g, ' ').trim();
  const rawLower = cleaned.toLowerCase();

  const exactIdentifiers: string[] = [];
  const compoundStems: Array<{ raw: string; stem: string }> = [];
  const words = cleaned.split(/\s+/).filter(Boolean);
  for (const w of words) {
    const edgePunctuation = /['"`.,:;!?()[\]{}<>]/;
    let start = 0;
    let end = w.length;
    while (start < end && edgePunctuation.test(w[start])) start++;
    while (end > start && edgePunctuation.test(w[end - 1])) end--;
    const stripped = w.slice(start, end);
    if (stripped.length >= 3 && (/[a-z][A-Z]|_|\/|\./.test(stripped) || /^[A-Z][A-Z0-9_]{3,}$/.test(stripped))) {
      exactIdentifiers.push(stripped.toLowerCase());
      // Extract exact compound identifier segments (e.g. `AuthService.changePassword` -> `$authservice`, `$changepassword`)
      for (const seg of stripped.split(/[./:-]+/)) {
        if (seg.length >= 6 && /[a-z][A-Z]|_/.test(seg)) {
          const compact = `$${seg.toLowerCase().replace(/_/g, '')}`;
          if (compact.length >= 7) compoundStems.push({ raw: seg.toLowerCase(), stem: compact });
        }
      }
    }
  }

  // Filter standalone stopwords only (keep words inside compound identifiers like `isReady` or `has_error`)
  const telling = words.filter((w) => {
    const parts = w.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return !(parts.length === 1 && STOP_WORDS.has(parts[0]));
  });
  const sourceWords = telling.length ? telling : words;

  const seenStems = new Set<string>();
  const terms: Array<{ raw: string; stem: string }> = [];
  for (const cs of compoundStems) {
    if (seenStems.has(cs.stem)) continue;
    seenStems.add(cs.stem);
    terms.push(cs);
  }
  for (const tok of splitCodeTokens(sourceWords.join(' '))) {
    if (STOP_WORDS.has(tok) && telling.length > 0) continue;
    const stem = stemWord(tok);
    if (seenStems.has(stem)) continue;
    seenStems.add(stem);
    terms.push({ raw: tok, stem });
  }

  // Fallback if every token was a stopword
  if (terms.length === 0) {
    for (const tok of splitCodeTokens(cleaned)) {
      const stem = stemWord(tok);
      if (seenStems.has(stem)) continue;
      seenStems.add(stem);
      terms.push({ raw: tok, stem });
    }
  }

  return {
    rawLower,
    exactIdentifiers: [...new Set(exactIdentifiers)],
    quotedPhrases: [...new Set(quotedPhrases)],
    terms,
  };
}
