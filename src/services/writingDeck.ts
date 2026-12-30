/**
 * Deck lookups for the writing page: the practice list, and the user's own
 * English for a character's components (so the breakdown beside the pad
 * says "女 (woman)" in the user's words when they have saved 女).
 */
import * as repo from '../db/repo';
import type { Meaning } from '../db/schema';
import { buildPracticeItems } from '../lib/hanzi/practiceSelection';

export async function loadPracticeItems() {
  const [meanings, sentences] = await Promise.all([repo.getAllMeanings(), repo.getAllSentences()]);
  return buildPracticeItems(meanings, sentences);
}

const TYPE_RANK: Record<Meaning['type'], number> = { component: 0, character: 1, word: 2 };

/**
 * The user's own saved meanings for the components of `char`.
 *
 * First the meanings linked under the character's own meanings in
 * meaning_links (role character / component / radical), which is how the
 * user has already broken it down; then any saved meaning whose headword is
 * the component itself.
 */
export async function loadComponentMeanings(
  char: string,
  components: string[],
): Promise<Map<string, Meaning>> {
  const out = new Map<string, Meaning>();
  const wanted = new Set(components);

  const own = await repo.getMeaningsByHeadword(char);
  const links = (await Promise.all(own.map((m) => repo.getMeaningLinksByParent(m.id)))).flat();
  if (links.length > 0) {
    const children = await repo.getMeaningsByIds(links.map((l) => l.childMeaningId));
    for (const c of children) {
      if (wanted.has(c.headword) && c.englishShort && !out.has(c.headword)) out.set(c.headword, c);
    }
  }

  for (const comp of wanted) {
    if (out.has(comp)) continue;
    const ms = (await repo.getMeaningsByHeadword(comp)).filter((m) => m.englishShort);
    ms.sort((a, b) => TYPE_RANK[a.type] - TYPE_RANK[b.type]);
    if (ms[0]) out.set(comp, ms[0]);
  }
  return out;
}
