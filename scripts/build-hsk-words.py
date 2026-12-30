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
from collections import Counter, defaultdict

src, out = sys.argv[1], sys.argv[2]
words = json.load(open(src, encoding='utf-8'))
SKIP = re.compile(r'(surname|variant of|old variant|archaic|used in|see |abbr\.)', re.I)

# complete.json lists a word's readings alphabetically, not by use: 追 has duī
# "to sculpt" before zhuī "to chase". These are the ones the rule below misses.
MAIN_READING = {
    '了': 'le5', '都': 'dou1', '还': 'hai2', '教': 'jiao1', '塞': 'sai1', '吗': 'ma5', '嘛': 'ma5', '秤': 'cheng4',
    '锯': 'ju4', '扛': 'kang2', '眯': 'mi1', '哦': 'o4', '刨': 'pao2', '翘': 'qiao4', '拾': 'shi2',
    '趟': 'tang4', '虾': 'xia1', '熨': 'yun4', '攒': 'zan3', '拽': 'zhuai4', '搂': 'lou3',
    '东西': 'dong1 xi5', '地方': 'di4 fang5', '大夫': 'dai4 fu5', '便宜': 'pian2 yi5',
    '多少': 'duo1 shao5', '告诉': 'gao4 su5', '故事': 'gu4 shi5', '好处': 'hao3 chu5',
    '结果': 'jie2 guo3', '重点': 'zhong4 dian3', '教学': 'jiao4 xue2', '尽快': 'jin3 kuai4',
    '本事': 'ben3 shi5', '工夫': 'gong1 fu5', '结实': 'jie1 shi5', '生意': 'sheng1 yi5',
    '人家': 'ren2 jia5', '大方': 'da4 fang5', '所长': 'suo3 zhang3', '妻子': 'qi1 zi5',
    '地道': 'di4 dao5', '琢磨': 'zuo2 mo5',
}


def numeric(form):
    return form['transcriptions']['numeric'].replace('u:', 'ü').replace('v', 'ü')


def candidates(w):
    """Readings that are not proper nouns (capitalised) and fit the word's length."""
    return [f for f in w['forms'] if numeric(f)[:1].islower() and len(numeric(f).split()) == len(w['simplified'])]


# How often each character has each reading in compounds with only one reading.
usage = defaultdict(Counter)
for w in words:
    forms = candidates(w)
    if len(w['simplified']) > 1 and len(forms) == 1:
        for char, syllable in zip(w['simplified'], numeric(forms[0]).lower().split()):
            usage[char][syllable] += 1


def main_form(w):
    """The reading the HSK list means: an override, else the one compounds use most."""
    forms = candidates(w)
    if not forms:
        return None
    word = w['simplified']
    if word in MAIN_READING:
        return next(f for f in forms if numeric(f).lower() == MAIN_READING[word])
    if len(word) == 1:
        return max(forms, key=lambda f: usage[word][numeric(f).lower()])
    return forms[0]


rows = []
for w in words:
    levels = [int(l.split('-')[1]) for l in w['level'] if l.startswith('new')]
    if not levels:
        levels = [int(l.split('-')[1]) for l in w['level']]
    level = min(levels)
    word = w['simplified']
    if level >= 7 and len(word) > 1:
        continue
    form = main_form(w)
    if not form:
        continue
    reading = numeric(form).lower()
    meaning = next((m for m in form['meanings'] if not SKIP.match(m)), None)
    if not meaning:
        continue
    meaning = re.sub(r'\s*\[.*?\]', '', meaning).split(';')[0].strip()
    rows.append([word, reading, level, w.get('frequency') or 999999, meaning])

rows.sort(key=lambda r: (r[2], r[3]))
with open(out, 'w', encoding='utf-8') as f:
    json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
print(len(rows), 'words')
