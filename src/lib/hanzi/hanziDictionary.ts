/**
 * Character breakdowns from Make Me a Hanzi's dictionary.txt (LGPL-3.0+,
 * shipped as public/makemeahanzi/dictionary.txt and precached by the service
 * worker like cedict.txt).
 *
 * Each line is one JSON object: the character's Ideographic Description
 * Sequence (`decomposition`, e.g. ⿰女马), its radical, an optional etymology
 * (pictographic / ideographic / pictophonetic, with semantic and phonetic
 * parts and a hint), and `matches`, which maps each stroke to the component
 * it belongs to as a path into the decomposition tree.
 */

export interface HanziEtymology {
  type: 'pictographic' | 'ideographic' | 'pictophonetic' | string;
  hint?: string;
  semantic?: string;
  phonetic?: string;
}

export interface HanziDictEntry {
  character: string;
  definition?: string;
  pinyin: string[];
  decomposition: string;
  radical: string;
  etymology?: HanziEtymology;
  /** Per stroke: path into the decomposition tree, or null if unmatched. */
  matches: (number[] | null)[];
}

export function parseDictionary(text: string): Map<string, HanziDictEntry> {
  const out = new Map<string, HanziDictEntry>();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const e = JSON.parse(trimmed) as HanziDictEntry;
      if (typeof e.character === 'string') out.set(e.character, e);
    } catch {
      // A malformed line loses one character, not the whole dictionary.
    }
  }
  return out;
}

let dictPromise: Promise<Map<string, HanziDictEntry>> | null = null;

/** Load (once) and parse the bundled dictionary. */
export function loadHanziDictionary(): Promise<Map<string, HanziDictEntry>> {
  if (!dictPromise) {
    dictPromise = fetch('/makemeahanzi/dictionary.txt')
      .then((r) => {
        if (!r.ok) throw new Error(`dictionary.txt: HTTP ${r.status}`);
        return r.text();
      })
      .then(parseDictionary)
      .catch((e) => {
        dictPromise = null; // allow a retry once back online
        throw e;
      });
  }
  return dictPromise;
}

// ── Ideographic Description Sequences ──────────────────────────────────────

export type IdsNode =
  | { kind: 'leaf'; char: string }
  | { kind: 'op'; op: string; children: IdsNode[] };

/** ⿲ and ⿳ take three operands; the rest of U+2FF0–U+2FFB take two. */
function arity(op: string): number {
  return op === '⿲' || op === '⿳' ? 3 : 2;
}

function isIdsOperator(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  return cp >= 0x2ff0 && cp <= 0x2ffb;
}

/** Parse an IDS string. '？' (unknown component) comes back as a leaf. */
export function parseIds(ids: string): IdsNode | null {
  const chars = Array.from(ids);
  let i = 0;
  function node(): IdsNode | null {
    if (i >= chars.length) return null;
    const ch = chars[i++];
    if (!isIdsOperator(ch)) return { kind: 'leaf', char: ch };
    const children: IdsNode[] = [];
    for (let k = 0; k < arity(ch); k++) {
      const c = node();
      if (!c) return null;
      children.push(c);
    }
    return { kind: 'op', op: ch, children };
  }
  const root = node();
  return root && i === chars.length ? root : null;
}

/** All the leaf characters under a node, in order. */
export function idsLeaves(node: IdsNode): string {
  return node.kind === 'leaf' ? node.char : node.children.map(idsLeaves).join('');
}

export interface CharacterComponent {
  /** Position among the top-level components. */
  index: number;
  /** The component's text: one character, or the leaves of a sub-structure. */
  text: string;
  /** True when the dictionary marks it '？' (unidentified). */
  unknown: boolean;
  role: 'meaning' | 'sound' | null;
  /** Stroke numbers that belong to this component. */
  strokes: number[];
}

/**
 * Top-level components of a character with the strokes that draw each one.
 * A character that does not decompose (a pictograph like 马, or ？) returns
 * an empty list.
 */
export function characterComponents(entry: HanziDictEntry): CharacterComponent[] {
  const root = parseIds(entry.decomposition);
  if (!root || root.kind === 'leaf') return [];
  const comps: CharacterComponent[] = root.children.map((child, index) => {
    const text = idsLeaves(child);
    const unknown = text.includes('？');
    const ety = entry.etymology;
    let role: CharacterComponent['role'] = null;
    if (ety?.semantic && text === ety.semantic) role = 'meaning';
    else if (ety?.phonetic && text === ety.phonetic) role = 'sound';
    return { index, text, unknown, role, strokes: [] };
  });
  entry.matches.forEach((path, stroke) => {
    if (path && path.length > 0 && comps[path[0]]) comps[path[0]].strokes.push(stroke);
  });
  return comps;
}

/** Top-level component index for each stroke (null when unmatched). */
export function strokeComponentIndex(entry: HanziDictEntry): (number | null)[] {
  return entry.matches.map((path) => (path && path.length > 0 ? path[0] : null));
}

/** First sense of a dictionary definition: "woman, girl; female" → "woman". */
export function shortDefinition(def: string | undefined): string | undefined {
  if (!def) return undefined;
  const first = def.split(/[;,]/)[0].trim();
  return first || undefined;
}

export interface ComponentGloss {
  text: string;
  /** English gloss: from the user's own meanings when present, else the dictionary. */
  gloss?: string;
  pinyin?: string;
  role: 'meaning' | 'sound' | null;
  unknown: boolean;
  strokes: number[];
  /** Where `gloss` came from, so the UI can show which are the user's own. */
  glossSource: 'deck' | 'dictionary' | null;
}

/**
 * Turn components into display rows. `deckGloss` returns the user's own
 * English for a component (from meaning_links / meanings) if they have one.
 */
export function glossComponents(
  entry: HanziDictEntry,
  dict: Map<string, HanziDictEntry>,
  deckGloss: (component: string) => string | undefined,
): ComponentGloss[] {
  return characterComponents(entry).map((c) => {
    const sub = Array.from(c.text).length === 1 ? dict.get(c.text) : undefined;
    const own = c.unknown ? undefined : deckGloss(c.text);
    const fromDict = shortDefinition(sub?.definition);
    return {
      text: c.text,
      gloss: own ?? fromDict,
      glossSource: own ? 'deck' : fromDict ? 'dictionary' : null,
      pinyin: sub?.pinyin?.[0],
      role: c.role,
      unknown: c.unknown,
      strokes: c.strokes,
    };
  });
}

/**
 * One-line formula, e.g. "妈 = 女 (woman, meaning) + 马 (mǎ, sound)".
 * Returns null when the character does not split into known parts.
 */
export function breakdownFormula(char: string, parts: ComponentGloss[]): string | null {
  if (parts.length === 0 || parts.every((p) => p.unknown)) return null;
  const terms = parts.map((p) => {
    if (p.unknown) return '?';
    const bits: string[] = [];
    if (p.role === 'sound') {
      if (p.pinyin) bits.push(p.pinyin);
      bits.push('sound');
    } else {
      if (p.gloss) bits.push(p.gloss);
      if (p.role === 'meaning') bits.push('meaning');
    }
    return bits.length ? `${p.text} (${bits.join(', ')})` : p.text;
  });
  return `${char} = ${terms.join(' + ')}`;
}

// ── Sub-characters worth saving to the deck ────────────────────────────────

/** Bare strokes: parts of a drawing, not characters anyone studies. */
const BARE_STROKES = new Set(Array.from('丶丿丨亅乚乀乁𠃌𠃊'));

export interface SubCharacter {
  char: string;
  english: string;
  /** Diacritic reading, or '' when the dictionary has none. */
  pinyin: string;
}

/**
 * The characters `char` is built from, each once, in reading order. Nested
 * structures are flattened (爱 = ⿱⿱爫冖友 gives 爫, 冖, 友). Unidentified
 * parts, bare strokes and parts without a definition are left out.
 */
export function subCharacters(char: string, dict: Map<string, HanziDictEntry>): SubCharacter[] {
  const entry = dict.get(char);
  if (!entry) return [];
  const leaves = characterComponents(entry).flatMap((c) => Array.from(c.text));
  return [...new Set(leaves)].flatMap((leaf) => {
    if (leaf === char || BARE_STROKES.has(leaf)) return [];
    const sub = dict.get(leaf);
    const english = shortDefinition(sub?.definition);
    return sub && english ? [{ char: leaf, english, pinyin: sub.pinyin[0] ?? '' }] : [];
  });
}

/**
 * Radicals are where splitting stops. The data will go on to split 扌 (hand)
 * into 二 + 亅 and 见 into 冂 + 儿, which describes the drawing and says
 * nothing about the meaning.
 */
export function isRadical(char: string, dict: Map<string, HanziDictEntry>): boolean {
  return dict.get(char)?.radical === char;
}
