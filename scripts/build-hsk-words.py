"""
Build src/data/hskWords.json from complete-hsk-vocabulary's complete.json
(https://github.com/drkameleon/complete-hsk-vocabulary, MIT).

    curl -sLO https://raw.githubusercontent.com/drkameleon/complete-hsk-vocabulary/main/complete.json
    python3 scripts/build-hsk-words.py complete.json src/data/hskWords.json

Each row is [word, numbered pinyin, HSK level, frequency rank, short meaning],
sorted easiest first. The level is the HSK 3.0 one where there is one, else
the HSK 2.0 one. Level-7 (advanced) words are kept only as single characters,
so rare syllables still have an example, without bloating the file.
"""
import json
import re
import sys

src, out = sys.argv[1], sys.argv[2]
words = json.load(open(src, encoding='utf-8'))
SKIP = re.compile(r'(surname|variant of|old variant|archaic|used in|see |abbr\.)', re.I)

rows = []
for w in words:
    levels = [int(l.split('-')[1]) for l in w['level'] if l.startswith('new')]
    if not levels:
        levels = [int(l.split('-')[1]) for l in w['level']]
    level = min(levels)
    word = w['simplified']
    if level >= 7 and len(word) > 1:
        continue
    # The first lowercase reading is the one the HSK list means; capitalised
    # readings are proper nouns.
    form = next((f for f in w['forms'] if f['transcriptions']['numeric'][:1].islower()), None)
    if not form:
        continue
    reading = form['transcriptions']['numeric'].lower().replace('u:', 'ü').replace('v', 'ü')
    if len(reading.split()) != len(word):
        continue
    meaning = next((m for m in form['meanings'] if not SKIP.match(m)), None)
    if not meaning:
        continue
    meaning = re.sub(r'\s*\[.*?\]', '', meaning).split(';')[0].strip()
    rows.append([word, reading, level, w.get('frequency') or 999999, meaning])

rows.sort(key=lambda r: (r[2], r[3]))
with open(out, 'w', encoding='utf-8') as f:
    json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
print(len(rows), 'words')
