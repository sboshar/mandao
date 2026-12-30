/**
 * The pinyin chart: every standard Mandarin syllable as initial × final, with
 * how to pronounce each part and the spelling rules that make the written form
 * differ from the sound.
 *
 * Pure data and pure functions, no UI and no dictionary access, so the rules
 * can be tested directly. Pronunciation guidance follows the standard
 * descriptions (Duanmu, The Phonology of Standard Chinese, 2007; Lin, The
 * Sounds of Chinese, 2007), written as English approximations for a learner.
 */

export type ToneNumber = 1 | 2 | 3 | 4;

export interface ToneInfo {
  tone: ToneNumber | 5;
  name: string;
  /** Pitch on the 1–5 scale Chao devised, e.g. "55". */
  contour: string;
  how: string;
}

export const TONES: ToneInfo[] = [
  {
    tone: 1,
    name: 'First tone',
    contour: '55',
    how: 'High and level. Start near the top of your comfortable range and hold it steady, as if singing one sustained note. Do not let it fall at the end.',
  },
  {
    tone: 2,
    name: 'Second tone',
    contour: '35',
    how: 'Rising, from mid to high, like the end of a surprised English question: "What?" Keep it short and confident rather than drawn out.',
  },
  {
    tone: 3,
    name: 'Third tone',
    contour: '214',
    how: 'Low. Dip down to the bottom of your range; the rise back up is only heard when the syllable is said on its own or before a pause. Before most other syllables it stays low and level (the "half-third"), and before another third tone it changes to a second tone.',
  },
  {
    tone: 4,
    name: 'Fourth tone',
    contour: '51',
    how: 'Falling sharply from high to low, like a firm English command: "No!" or "Stop!" Start high, it is a big drop.',
  },
  {
    tone: 5,
    name: 'Neutral tone',
    contour: 'short',
    how: 'Short and light, with no tone of its own. Its pitch depends on the syllable before it: a little lower after a first, second or fourth tone, a little higher after a third. Written with no tone mark, as in 吗 ma or the second syllable of 妈妈 māma.',
  },
];

export interface PartInfo {
  /** As written in pinyin, e.g. "zh" or "iou". */
  id: string;
  /** How it is usually seen on the page when it differs from id, e.g. "iu" for "iou". */
  written?: string;
  /** The nearest English sound, kept short. */
  sounds: string;
  /** Longer guidance, the mistakes English speakers tend to make. */
  how: string;
  /** The sound respelled for an English reader, used to sound out a syllable: "way" for uei. */
  say: string;
}

/** Where the mouth makes a consonant. Neighbours in a group share a tongue position. */
export type Place = 'none' | 'lips' | 'tip' | 'back' | 'down' | 'curled' | 'teeth';

export const PLACE_LABEL: Record<Place, string> = {
  none: 'None',
  lips: 'Lips',
  tip: 'Tongue tip',
  back: 'Back of tongue',
  down: 'Tongue down',
  curled: 'Tongue curled',
  teeth: 'Behind teeth',
};

export interface InitialInfo extends PartInfo {
  place: Place;
  /** An English word with the matching letters in brackets, e.g. "s[p]in". */
  hint: string;
}

/** '' is the zero initial: syllables that begin with a vowel. */
export const INITIALS: InitialInfo[] = [
  { id: 'b', place: 'lips', hint: 's[p]in', say: 'b', sounds: 'p in "spin"', how: 'Not a voiced English b. Unaspirated: no burst of air. Hold a hand in front of your mouth: b should barely move it, p should.' },
  { id: 'p', place: 'lips', hint: '[p]in', say: 'p', sounds: 'p in "pin"', how: 'Aspirated, with a strong burst of air. The burst of air, not voicing, is what separates p from b.' },
  { id: 'm', place: 'lips', hint: '[m]e', say: 'm', sounds: 'm in "me"', how: 'As in English.' },
  { id: 'f', place: 'lips', hint: '[f]ar', say: 'f', sounds: 'f in "far"', how: 'As in English.' },
  { id: 'd', place: 'tip', hint: 's[t]op', say: 'd', sounds: 't in "stop"', how: 'Unaspirated, no burst of air. Not a voiced English d.' },
  { id: 't', place: 'tip', hint: '[t]op', say: 't', sounds: 't in "top"', how: 'Aspirated, with a strong burst of air.' },
  { id: 'n', place: 'tip', hint: '[n]o', say: 'n', sounds: 'n in "no"', how: 'As in English.' },
  { id: 'l', place: 'tip', hint: '[l]eaf', say: 'l', sounds: 'l in "leaf"', how: 'A clear l at the start of the syllable. Mandarin has no "dark" l, because l never ends a syllable.' },
  { id: 'g', place: 'back', hint: 's[k]in', say: 'g', sounds: 'k in "skin"', how: 'Unaspirated, no burst of air. Not a voiced English g.' },
  { id: 'k', place: 'back', hint: '[k]in', say: 'k', sounds: 'k in "kin"', how: 'Aspirated, with a strong burst of air.' },
  { id: 'h', place: 'back', hint: 'lo[ch]', say: 'h', sounds: 'h, but rougher', how: 'Made further back than English h, with some friction, between h and the ch in Scottish "loch". Do not overdo the scrape.' },
  { id: 'j', place: 'down', hint: '[j]eep', say: 'j', sounds: 'j in "jeep", tongue down', how: 'Tongue tip rests behind the lower front teeth while the middle of the tongue presses the roof of the mouth. Unaspirated. Only ever followed by i or ü.' },
  { id: 'q', place: 'down', hint: '[ch]eap', say: 'ch', sounds: 'ch in "cheap", tongue down', how: 'Not "kw". Same tongue position as j, but aspirated with a strong burst of air. Only ever followed by i or ü.' },
  { id: 'x', place: 'down', hint: '[sh]eep', say: 'sh', sounds: 'between s and sh', how: 'Not "ks". Tongue tip behind the lower front teeth, lips spread, as in a whispered "she" said with a smile. Only ever followed by i or ü.' },
  { id: 'zh', place: 'curled', hint: '[j]udge', say: 'j', sounds: 'j in "judge", tongue curled', how: 'Curl the tongue tip up toward the ridge behind the top teeth (retroflex). Unaspirated.' },
  { id: 'ch', place: 'curled', hint: '[ch]urch', say: 'ch', sounds: 'ch in "church", tongue curled', how: 'Same curled tongue as zh, aspirated with a strong burst of air.' },
  { id: 'sh', place: 'curled', hint: '[sh]irt', say: 'sh', sounds: 'sh in "shirt", tongue curled', how: 'Same curled tongue as zh and ch.' },
  { id: 'r', place: 'curled', hint: 'plea[s]ure', say: 'r', sounds: 's in "pleasure", tongue curled', how: 'Not the English r. Tongue curled as for sh, but voiced: halfway between the English r and the s in "pleasure".' },
  { id: 'z', place: 'teeth', hint: 'ki[ds]', say: 'dz', sounds: 'ds in "kids"', how: 'Not an English z. Tongue tip at the back of the top teeth, unaspirated.' },
  { id: 'c', place: 'teeth', hint: 'ca[ts]', say: 'ts', sounds: 'ts in "cats"', how: 'Not "k" or "s". Like the ts in "cats", aspirated with a strong burst of air.' },
  { id: 's', place: 'teeth', hint: '[s]un', say: 's', sounds: 's in "sun"', how: 'As in English.' },
  { id: '', place: 'none', hint: '', say: '', sounds: 'no consonant', how: 'The syllable starts with its vowel. When that vowel is i, u or ü, the spelling adds y or w in front, which are not pronounced as separate sounds (see the note on that row).' },
];

export type FinalKind = 'simple' | 'compound' | 'nasal';

export const FINAL_KINDS: { kind: FinalKind; title: string; text: string }[] = [
  { kind: 'simple', title: 'Simple finals', text: 'one steady vowel' },
  { kind: 'compound', title: 'Compound finals', text: 'the vowel moves' },
  { kind: 'nasal', title: 'Nasal finals', text: 'end in n or ng' },
];

/**
 * Finals in chart order. "-i" is the buzzing i of zi and shi: pinyin writes it
 * like the i of bi, but it is another vowel, so it gets its own row.
 */
export const FINALS: (PartInfo & { kind: FinalKind })[] = [
  { kind: 'simple', id: 'a', say: 'ah', sounds: 'a in "father"', how: 'Open and clear.' },
  { kind: 'simple', id: 'o', say: 'wo', sounds: 'o in "more"', how: 'Rounded lips. Only appears alone after b, p, m, f, where it sounds like "uo": bo ≈ "bwo".' },
  { kind: 'simple', id: 'e', say: 'uh', sounds: 'u in "duh"', how: 'Not "eh". Say "uh" with the tongue pulled back and the lips unrounded, close to the vowel in British "her" with no r.' },
  { kind: 'simple', id: 'i', say: 'ee', sounds: '"ee" in "see"', how: 'As in English. The i written after z, c, s, zh, ch, sh and r is a different sound, on its own row.' },
  { kind: 'simple', id: '-i', say: 'a buzz', sounds: 'a buzz, not "ee"', how: 'Written i, but a different sound from the i in bi or ji. There is no "ee" in it: keep the tongue where the consonant put it and just add voice. After z, c, s it buzzes like a z; after zh, ch, sh, r it is closer to an American "r".' },
  { kind: 'simple', id: 'u', say: 'oo', sounds: '"oo" in "too"', how: 'Lips well rounded. After j, q, x and y the letter u is really ü (see that row).' },
  { kind: 'simple', id: 'ü', say: 'ü', sounds: 'French "u", German "ü"', how: 'Say "ee", then round your lips tightly without moving your tongue. Written u after j, q, x, y (ju, qu, xu, yu), and ü only after n and l, where nu and nü are different syllables.' },
  { kind: 'simple', id: 'er', say: 'ar', sounds: '"ar" in American "are"', how: 'An "uh" with the tongue curled back. Only ever on its own, as in 二 èr or 儿 ér.' },
  { kind: 'compound', id: 'ai', say: 'eye', sounds: '"eye"', how: 'As in English "eye".' },
  { kind: 'compound', id: 'ei', say: 'ay', sounds: '"ay" in "day"', how: 'Here the e sounds like "ay", not like the e in de.' },
  { kind: 'compound', id: 'ao', say: 'ow (as in cow)', sounds: '"ow" in "cow"', how: 'Not "ay-oh". Like the ow in "cow".' },
  { kind: 'compound', id: 'ou', say: 'oh', sounds: '"oh"', how: 'Like the o in "go".' },
  { kind: 'compound', id: 'ia', say: 'yah', sounds: '"yah"', how: 'i glides into a.' },
  { kind: 'compound', id: 'ie', say: 'yeh', sounds: '"yeh"', how: 'Here e sounds like the e in "yes", not like the e in de.' },
  { kind: 'compound', id: 'iao', say: 'yow', sounds: '"yow"', how: 'i glides into ao, as in "meow".' },
  { kind: 'compound', id: 'iou', say: 'yo', written: 'iu', sounds: '"yo(u)"', how: 'Written iu after a consonant (liu, jiu), but pronounced i-o-u: there is a short o in the middle, clearest in the third and fourth tones. liù ≈ "lyoh".' },
  { kind: 'compound', id: 'ua', say: 'wah', sounds: '"wah"', how: 'u glides into a.' },
  { kind: 'compound', id: 'uo', say: 'wo', sounds: '"wo"', how: 'u glides into o.' },
  { kind: 'compound', id: 'uai', say: 'why', sounds: '"why"', how: 'u glides into ai.' },
  { kind: 'compound', id: 'uei', say: 'way', written: 'ui', sounds: '"way"', how: 'Written ui after a consonant (gui, dui), but pronounced u-e-i: guì ≈ "gway". The e is clearest in the third and fourth tones.' },
  { kind: 'compound', id: 'üe', say: 'ü-eh', sounds: '"ü-eh"', how: 'ü glides into an e as in "yes". Written ue after j, q, x, y.' },
  { kind: 'nasal', id: 'an', say: 'ahn', sounds: '"ahn", tongue forward', how: 'A front a, tongue forward, ending in n.' },
  { kind: 'nasal', id: 'en', say: 'un', sounds: '"un" in "under"', how: 'The e is a short "uh", ending in n.' },
  { kind: 'nasal', id: 'ang', say: 'ahng', sounds: '"ahng"', how: 'A back a as in "father", ending in ng. Keep it distinct from an.' },
  { kind: 'nasal', id: 'eng', say: 'ung', sounds: '"ung" in "lung"', how: 'The e is a short "uh", ending in ng.' },
  { kind: 'nasal', id: 'ong', say: 'oong', sounds: '"oong"', how: 'Not "ong" as in "song". The vowel is close to the oo in "book", ending in ng.' },
  { kind: 'nasal', id: 'ian', say: 'yen', sounds: '"yen"', how: 'Not "yan". The a is raised by the i before it and sounds like the e in "yes": tiān ≈ "tyen".' },
  { kind: 'nasal', id: 'in', say: 'een', sounds: '"een"', how: 'ee + n.' },
  { kind: 'nasal', id: 'iang', say: 'yahng', sounds: '"yahng"', how: 'i glides into ang. Unlike ian, the a stays open.' },
  { kind: 'nasal', id: 'ing', say: 'eeng', sounds: '"eeng"', how: 'ee + ng, often with a slight "uh" glide before the ng.' },
  { kind: 'nasal', id: 'iong', say: 'yoong', sounds: '"yoong"', how: 'i glides into ong.' },
  { kind: 'nasal', id: 'uan', say: 'wahn', sounds: '"wahn"', how: 'u glides into an. After j, q, x, y it is üan instead (see that row).' },
  { kind: 'nasal', id: 'uen', say: 'wun', written: 'un', sounds: '"wun"', how: 'Written un after a consonant (dun, lun), but pronounced u-e-n: dùn ≈ "dwun". After j, q, x, y, un is ün instead.' },
  { kind: 'nasal', id: 'uang', say: 'wahng', sounds: '"wahng"', how: 'u glides into ang.' },
  { kind: 'nasal', id: 'ueng', say: 'wung', sounds: '"wung"', how: 'Only exists as weng, with no consonant before it.' },
  { kind: 'nasal', id: 'üan', say: 'ü-en', sounds: '"ü-en"', how: 'ü glides into an a raised toward "e", as in ian. Written uan after j, q, x, y: juān, quán, xuǎn, yuàn.' },
  { kind: 'nasal', id: 'ün', say: 'ü-n', sounds: '"ü-n"', how: 'ü + n. Written un after j, q, x, y: jūn, qún, xùn, yún, which are not the same un as dun.' },
];

/**
 * Every standard syllable, as written. Rare interjections (m, n, ng, hm, yo,
 * lo) and dialect-only forms are left out on purpose: they would add cells a
 * learner never meets. A test checks each one against CC-CEDICT.
 */
const VALID = new Set(
  `a o e ai ei ao ou an en ang eng er
yi ya ye yao you yan yin yang ying yong
wu wa wo wai wei wan wen wang weng
yu yue yuan yun
ba bo bai bei bao ban ben bang beng bi bie biao bian bin bing bu
pa po pai pei pao pou pan pen pang peng pi pie piao pian pin ping pu
ma mo me mai mei mao mou man men mang meng mi mie miao miu mian min ming mu
fa fo fei fou fan fen fang feng fu
da de dai dei dao dou dan dang deng dong di dia die diao diu dian ding du duo dui duan dun
ta te tai tao tou tan tang teng tong ti tie tiao tian ting tu tuo tui tuan tun
na ne nai nei nao nou nan nen nang neng nong ni nie niao niu nian nin niang ning nu nuo nuan nü nüe
la le lai lei lao lou lan lang leng long li lia lie liao liu lian lin liang ling lu luo luan lun lü lüe
ga ge gai gei gao gou gan gen gang geng gong gu gua guo guai gui guan gun guang
ka ke kai kao kou kan ken kang keng kong ku kua kuo kuai kui kuan kun kuang
ha he hai hei hao hou han hen hang heng hong hu hua huo huai hui huan hun huang
ji jia jie jiao jiu jian jin jiang jing jiong ju jue juan jun
qi qia qie qiao qiu qian qin qiang qing qiong qu que quan qun
xi xia xie xiao xiu xian xin xiang xing xiong xu xue xuan xun
zhi zha zhe zhai zhao zhou zhan zhen zhang zheng zhong zhu zhua zhuo zhuai zhui zhuan zhun zhuang
chi cha che chai chao chou chan chen chang cheng chong chu chuo chuai chui chuan chun chuang
shi sha she shai shei shao shou shan shen shang sheng shu shua shuo shuai shui shuan shun shuang
ri re rao rou ran ren rang reng rong ru ruo rui ruan run
zi za ze zai zei zao zou zan zen zang zeng zong zu zuo zui zuan zun
ci ca ce cai cao cou can cen cang ceng cong cu cuo cui cuan cun
si sa se sai sao sou san sen sang seng song su suo sui suan sun`.split(/\s+/),
);

export const ALL_SYLLABLES: readonly string[] = [...VALID];

/** Initials whose written i is the buzzing "-i", never "ee". */
const BUZZ_AFTER = ['z', 'c', 's', 'zh', 'ch', 'sh', 'r'];

const ZERO_INITIAL_SPELLING: Record<string, string> = {
  i: 'yi', ia: 'ya', ie: 'ye', iao: 'yao', iou: 'you', ian: 'yan', in: 'yin',
  iang: 'yang', ing: 'ying', iong: 'yong',
  u: 'wu', ua: 'wa', uo: 'wo', uai: 'wai', uei: 'wei', uan: 'wan', uen: 'wen',
  uang: 'wang', ueng: 'weng',
  ü: 'yu', üe: 'yue', üan: 'yuan', ün: 'yun',
};

/**
 * The written syllable for an initial and a final, or null when Mandarin has
 * no such syllable. Applies the spelling rules in order: y/w for the zero
 * initial, ü written u after j/q/x, and iou/uei/uen shortened after a consonant.
 */
export function spell(initial: string, final: string): string | null {
  let s: string;
  if (initial === '') {
    s = ZERO_INITIAL_SPELLING[final] ?? final;
  } else {
    let f = final;
    const buzzes = BUZZ_AFTER.includes(initial);
    if (buzzes && f === 'i') return null;
    if (f === '-i') {
      if (!buzzes) return null;
      f = 'i';
    }
    const jqx = ['j', 'q', 'x'].includes(initial);
    // j, q, x only ever take i- and ü- finals: their "u" is always ü.
    if (jqx && f.startsWith('u')) return null;
    if (jqx && f.startsWith('ü')) f = 'u' + f.slice(1);
    if (f === 'iou') f = 'iu';
    else if (f === 'uei') f = 'ui';
    else if (f === 'uen') f = 'un';
    s = initial + f;
  }
  return VALID.has(s) ? s : null;
}

/** Split a written syllable back into its chart initial and final. */
export function parseSyllable(syllable: string): { initial: string; final: string } | null {
  for (const ini of INITIALS) {
    for (const fin of FINALS) {
      if (spell(ini.id, fin.id) === syllable) return { initial: ini.id, final: fin.id };
    }
  }
  return null;
}

export interface SoundPart {
  text: string;
  /** "silent": written but not said. "real": said but not written, or not said as written. */
  kind: 'plain' | 'silent' | 'real';
}

/** Finals whose sound differs from their letters after a consonant. [x] is what is really said. */
const REAL_FINAL: Record<string, string> = {
  e: '[uh]', o: '[u]o', iou: 'i[o]u', uei: 'u[e]i', uen: 'u[e]n', ian: 'i[e]n',
  ong: '[oo]ng', iong: 'i[oo]ng',
};

/** The same for syllables with no consonant; (x) is a silent letter. */
const REAL_ALONE: Record<string, string> = {
  e: '[uh]', i: '(y)i', in: '(y)in', ing: '(y)ing', u: '(w)u',
  ü: '(y)[ü]', üe: '(y)[ü]e', üan: '(y)[ü][e]n', ün: '(y)[ü]n',
  ian: 'y[e]n', iong: 'y[oo]ng',
};

/** The same for j, q, x, where ü loses its dots. */
const REAL_JQX: Record<string, string> = { ü: '[ü]', üe: '[ü]e', üan: '[ü][e]n', ün: '[ü]n' };

/**
 * A syllable as it is said, marked against how it is spelled: dui is d, u, a
 * hidden e, i; yu is a silent y and an ü. Syllables that sound as written come
 * back as one plain part.
 */
export function soundParts(initial: string, final: string): SoundPart[] {
  const written = spell(initial, final);
  if (!written) return [];
  let marked: string | undefined;
  if (initial === '') marked = REAL_ALONE[final];
  else if (final === '-i') marked = `${initial}[${['z', 'c', 's'].includes(initial) ? 'z' : 'r'}]`;
  else {
    const f = (['j', 'q', 'x'].includes(initial) && REAL_JQX[final]) || REAL_FINAL[final];
    if (f) marked = initial + f;
  }
  if (!marked) return [{ text: written, kind: 'plain' }];
  return (marked.match(/\[[^\]]+\]|\([^)]+\)|[^[(]+/g) ?? []).map((t) =>
    t[0] === '['
      ? { text: t.slice(1, -1), kind: 'real' }
      : t[0] === '('
        ? { text: t.slice(1, -1), kind: 'silent' }
        : { text: t, kind: 'plain' },
  );
}

/** Whether a syllable is said differently from how it is spelled. */
export function hasSpellingTrap(initial: string, final: string): boolean {
  return soundParts(initial, final).some((p) => p.kind !== 'plain');
}

/** A syllable sounded out for an English reader, e.g. ["d", "way"] for dui. */
export function sayLike(initial: string, final: string): string[] {
  const ini = INITIALS.find((i) => i.id === initial)!;
  const fin = FINALS.find((f) => f.id === final)!;
  if (final === '-i') return [ini.say, ['z', 'c', 's'].includes(initial) ? 'zz' : 'rr'];
  if (initial === '') return [final === 'o' ? 'aw' : fin.say];
  return [ini.say, fin.say];
}

/**
 * How one final is spelled on its own and after consonants: wei alone, but -ui
 * in dui and gui. Null for finals that are always spelled the same.
 */
export function finalSpellings(
  final: string,
): { alone: string; joined: { ending: string; examples: string[] }[] } | null {
  if (!ZERO_INITIAL_SPELLING[final]) return null;
  const joined = new Map<string, string[]>();
  for (const { id } of INITIALS) {
    const s = id && spell(id, final);
    if (!s) continue;
    const ending = s.slice(id.length);
    joined.set(ending, [...(joined.get(ending) ?? []), s]);
  }
  return {
    alone: ZERO_INITIAL_SPELLING[final],
    joined: [...joined].map(([ending, all]) => ({ ending, examples: all.slice(0, 3) })),
  };
}

export interface SpecialNote {
  id: string;
  title: string;
  text: string;
}

/**
 * The places where pinyin spelling and pronunciation part ways, for one
 * syllable. Ordered most surprising first, since the top one or two are what
 * a learner will read.
 */
export function specialNotes(initial: string, final: string): SpecialNote[] {
  const notes: SpecialNote[] = [];
  const written = spell(initial, final);
  if (!written) return notes;

  if (initial === '' && written.startsWith('yu')) {
    notes.push({
      id: 'yu-is-u',
      title: 'yu is ü, not "you"',
      text: `The y is only spelling, and the u is really ü. ${written} is pronounced ${final}: round your lips on "ee". It never sounds like the English word "you".`,
    });
  } else if (initial === '' && (written.startsWith('y') || written.startsWith('w'))) {
    const silent = written[0];
    notes.push({
      id: 'yw-spelling',
      title: `The ${silent} is spelling, not an extra sound`,
      text: ['i', 'u', 'in', 'ing'].includes(final)
        ? `${written} is just ${final}. Pinyin does not start a syllable with ${final[0]}, so it writes ${silent} in front, but the ${silent} adds no sound: ${written} = "${({ i: 'ee', u: 'oo', in: 'een', ing: 'eeng' } as Record<string, string>)[final]}".`
        : `${written} is the final ${final} with no consonant. The ${silent} stands for the ${final[0]} glide it already starts with, so do not add a second ${silent} sound on top.`,
    });
  }

  if (['j', 'q', 'x'].includes(initial) && final.startsWith('ü')) {
    notes.push({
      id: 'u-after-jqx',
      title: 'This u is really ü',
      text: `After j, q and x the two dots on ü are dropped, because these consonants are never followed by a plain u. ${written} is pronounced with ü: lips rounded, tongue as for "ee".`,
    });
  }

  if ((initial === 'n' || initial === 'l') && final.startsWith('ü')) {
    notes.push({
      id: 'nu-vs-nü',
      title: `${written} keeps its dots`,
      text: `After n and l both u and ü occur, so the dots stay: ${initial}u and ${written} are different syllables (怒 nù "anger", 女 nǚ "woman").`,
    });
  }

  if (['b', 'p', 'm', 'f'].includes(initial) && final === 'o') {
    notes.push({
      id: 'bo-is-buo',
      title: `${written} sounds like "${initial}wo"`,
      text: `After b, p, m and f, o is pronounced uo, with a short w glide: ${written} ≈ "${initial}wo". Pinyin writes plain o here because uo never follows these consonants.`,
    });
  }

  if (final === 'iou' && initial !== '') {
    notes.push({
      id: 'iu-is-iou',
      title: `${written} hides an o`,
      text: `iu is shortened from iou. ${written} is pronounced "${initial}yo(u)", with an o in the middle that is clearest in the third and fourth tones.`,
    });
  }
  if (final === 'uei' && initial !== '') {
    notes.push({
      id: 'ui-is-uei',
      title: `${written} sounds like "${initial}way"`,
      text: `ui is shortened from uei. ${written} is pronounced with an "ay" in it, clearest in the third and fourth tones: ${written} ≈ "${initial}way".`,
    });
  }
  if (final === 'uen' && initial !== '') {
    notes.push({
      id: 'un-is-uen',
      title: `${written} sounds like "${initial}wun"`,
      text: `un is shortened from uen, so there is a short "uh" before the n: ${written} ≈ "${initial}wun". It is not the un in jun, qun, xun, yun, which is ün.`,
    });
  }
  if (final === 'ün' && initial !== '') {
    notes.push({
      id: 'un-is-ün',
      title: `This un is ün`,
      text: `After j, q, x, un means ün: ${written} rhymes with 云 yún, not with 吨 dūn.`,
    });
  }

  if (final === '-i' && ['z', 'c', 's'].includes(initial)) {
    notes.push({
      id: 'zi-buzz',
      title: 'This i is not "ee"',
      text: `After z, c and s the i is a buzzing continuation of the consonant: hold the ${initial} and voice it, with the tongue staying near the teeth. ${written} sounds like "${initial === 'z' ? 'dzz' : initial === 'c' ? 'tsz' : 'sz'}", never "${initial}ee".`,
    });
  }
  if (final === '-i' && ['zh', 'ch', 'sh', 'r'].includes(initial)) {
    notes.push({
      id: 'zhi-buzz',
      title: 'This i is not "ee"',
      text: `After zh, ch, sh and r the i is the curled consonant held and voiced, close to an American "r" sound: ${written} ≈ "${({ zh: 'jr', ch: 'chr', sh: 'shr', r: 'rr' } as Record<string, string>)[initial]}", never "${initial}ee".`,
    });
  }

  if (final === 'ian' || final === 'üan') {
    notes.push({
      id: 'ian-is-yen',
      title: `The a sounds like "e"`,
      text:
        `In ${final} the a is pulled up toward e by the glide before it: ${written} ≈ "${written.replace(/an$/, 'en')}".` +
        (final === 'ian' ? ' Compare iang (yang, liang), where the a stays open.' : ''),
    });
  }

  if (final === 'e') {
    notes.push({
      id: 'e-is-uh',
      title: 'e is "uh", not "eh"',
      text: `On its own, e is a back "uh" with unrounded lips: ${written} ≈ "${initial}uh". The e only sounds like "eh" in ie and üe (ye, yue, xie, jue), and like "ay" in ei.`,
    });
  }

  if (final === 'ong' || final === 'iong') {
    notes.push({
      id: 'ong-is-oong',
      title: 'ong is "oong"',
      text: `The o in ${final} is close to the oo in "book": ${written} ≈ "${written.replace(/ong$/, 'oong')}". It does not rhyme with English "song".`,
    });
  }

  if (initial === 'q' || initial === 'x' || initial === 'c') {
    notes.push({
      id: 'letter-trap',
      title: `${initial} is not the English ${initial}`,
      text:
        initial === 'q'
          ? 'q sounds like the ch in "cheap", with the tongue tip down. Never "kw".'
          : initial === 'x'
            ? 'x sounds between s and sh, tongue tip down and lips spread. Never "ks" or "z".'
            : 'c sounds like the ts in "cats", with a burst of air. Never "k" or "s".',
    });
  }

  return notes;
}

/** Diacritic for one vowel and tone; tones 1–4 only. */
const MARKS: Record<string, string[]> = {
  a: ['ā', 'á', 'ǎ', 'à'],
  e: ['ē', 'é', 'ě', 'è'],
  i: ['ī', 'í', 'ǐ', 'ì'],
  o: ['ō', 'ó', 'ǒ', 'ò'],
  u: ['ū', 'ú', 'ǔ', 'ù'],
  ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ'],
};

/**
 * Place the tone mark: on a or e if present, on the o of ou, otherwise on the
 * last vowel. That last rule is why it is guì and liù, not gùi and lìu.
 */
export function markTone(syllable: string, tone: ToneNumber | 5): string {
  if (tone === 5) return syllable;
  const chars = Array.from(syllable);
  let idx = chars.findIndex((c) => c === 'a' || c === 'e');
  if (idx === -1) {
    const ou = syllable.indexOf('ou');
    if (ou !== -1) idx = Array.from(syllable.slice(0, ou)).length;
  }
  if (idx === -1) {
    for (let i = chars.length - 1; i >= 0; i--) {
      if (MARKS[chars[i]]) {
        idx = i;
        break;
      }
    }
  }
  if (idx === -1) return syllable;
  chars[idx] = MARKS[chars[idx]][tone - 1];
  return chars.join('');
}

export const TONE_MARK_RULE =
  'The tone mark goes on a or e when the syllable has one; on the o of ou; otherwise on the last vowel. So it is guì and liù (the mark lands on the last letter of ui and iu), but hǎo and gòu.';

/** The syllable in CC-CEDICT's numbered form, ü as "u:" folded to ü, e.g. "lü4". */
export function numbered(syllable: string, tone: ToneNumber | 5): string {
  return `${syllable}${tone}`;
}

/**
 * The northern version of a syllable, or null when it has none. Many northern
 * speakers slide through an "uh" between the ee and the ng of -ing.
 */
export function northernSound(initial: string, final: string): string | null {
  if (final !== 'ing' || !spell(initial, final)) return null;
  return [...sayLike(initial, final).slice(0, -1), 'ee-uhng'].join(' + ');
}

export interface ErhuaWord {
  word: string;
  /** The syllable the r lands on. */
  syllable: string;
  /** As pinyin writes it: the plain syllable plus r. */
  pinyin: string;
  /** Roughly what is said once the r has changed the ending. */
  said: string;
  gloss: string;
}

/**
 * Common words with érhuà, the r that northern speech adds to some words. Only
 * ones that text-to-speech says with the r merged in are here; it reads others
 * (小孩儿, 电影儿) with a separate "er" syllable.
 */
export const ERHUA: ErhuaWord[] = (
  [
    ['哪儿', 'na', 'nǎr', 'nǎr', 'where'],
    ['那儿', 'na', 'nàr', 'nàr', 'there'],
    ['这儿', 'zhe', 'zhèr', 'zhèr', 'here'],
    ['花儿', 'hua', 'huār', 'huār', 'flower'],
    ['画儿', 'hua', 'huàr', 'huàr', 'picture'],
    ['歌儿', 'ge', 'gēr', 'gēr', 'song'],
    ['活儿', 'huo', 'huór', 'huór', 'work, job'],
    ['干活儿', 'huo', 'gàn huór', 'gàn huór', 'to work'],
    ['大伙儿', 'huo', 'dà huǒr', 'dà huǒr', 'everyone'],
    ['昨儿', 'zuo', 'zuór', 'zuór', 'yesterday'],
    ['老头儿', 'tou', 'lǎo tóur', 'lǎo tóur', 'old man'],
    ['球儿', 'qiu', 'qiúr', 'qiúr', 'ball'],
    ['鸟儿', 'niao', 'niǎor', 'niǎor', 'bird'],
    ['没事儿', 'shi', 'méi shìr', 'méi shèr', "it's fine"],
    ['字儿', 'zi', 'zìr', 'zèr', 'written character'],
    ['词儿', 'ci', 'cír', 'cér', 'word'],
    ['一块儿', 'kuai', 'yí kuàir', 'yí kuàr', 'together'],
    ['一会儿', 'hui', 'yí huìr', 'yí huèr', 'a little while'],
    ['味儿', 'wei', 'wèir', 'wèr', 'smell, taste'],
    ['玩儿', 'wan', 'wánr', 'wár', 'to play, have fun'],
    ['好玩儿', 'wan', 'hǎo wánr', 'hǎo wár', 'fun'],
    ['一点儿', 'dian', 'yì diǎnr', 'yì diǎr', 'a little'],
    ['有点儿', 'dian', 'yǒu diǎnr', 'yǒu diǎr', 'a bit, somewhat'],
    ['快点儿', 'dian', 'kuài diǎnr', 'kuài diǎr', 'hurry up'],
    ['馅儿', 'xian', 'xiànr', 'xiàr', 'filling'],
    ['心眼儿', 'yan', 'xīn yǎnr', 'xīn yǎr', 'heart, intention'],
    ['圈儿', 'quan', 'quānr', 'quār', 'circle'],
    ['门儿', 'men', 'ménr', 'mér', 'door'],
    ['哥们儿', 'men', 'gē menr', 'gē mer', 'buddy'],
    ['份儿', 'fen', 'fènr', 'fèr', 'share, portion'],
    ['冰棍儿', 'gun', 'bīng gùnr', 'bīng guèr', 'ice lolly'],
    ['今儿', 'jin', 'jīnr', 'jiēr', 'today'],
    ['有空儿', 'kong', 'yǒu kòngr', 'yǒu kòr', 'to have free time'],
    ['胡同儿', 'tong', 'hú tòngr', 'hú tòr', 'alley'],
    ['板凳儿', 'deng', 'bǎn dèngr', 'bǎn dèr', 'bench'],
  ] as const
).map(([word, syllable, pinyin, said, gloss]) => ({ word, syllable, pinyin, said, gloss }));

/** What the northern r does to a final, or null for er, which already has it. */
export function erhuaRule(final: string): string | null {
  if (final === 'er') return null;
  if (final.endsWith('ng')) return 'The ng drops out before the r, and the vowel goes through the nose.';
  if (final === 'in' || final === 'ün') return 'The n drops out and "er" takes its place.';
  if (final.endsWith('n')) return 'The n drops out before the r.';
  if (final === '-i') return 'The buzzing i turns into "er".';
  if (final === 'i' || final === 'ü') return 'It gains an "er" on the end, still in one beat.';
  if (final.endsWith('i')) return 'The final i drops out before the r.';
  return 'The r is simply added on the end.';
}
