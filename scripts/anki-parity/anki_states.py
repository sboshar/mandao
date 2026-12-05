"""Record what Anki's real scheduler does, as fixtures for ankiParity.test.ts.

Asks Anki's own backend (the `anki` package from PyPI, which bundles the Rust
scheduler) for the next states of cards in controlled states, under several
deck settings, and writes them as JSON.

Run it with fuzz off and a fixed time zone, so the output is the deterministic
scheduling maths and the test can reproduce "today" exactly:

    python3 -m venv /tmp/ankienv && /tmp/ankienv/bin/pip install anki==25.9.5
    ANKI_TEST_MODE=1 TZ=America/New_York /tmp/ankienv/bin/python \
        scripts/anki-parity/anki_states.py > src/lib/anki/__fixtures__/anki-states.json

ANKI_TEST_MODE is Anki's own switch: it disables fuzz in the backend.
"""
import json
import os
import sys
import tempfile
import time

import anki.buildinfo
from anki.cards_pb2 import FsrsMemoryState
from anki.collection import Collection

DAY = 86400

CONFIGS = [
    {"name": "defaults", "learn": [1.0, 10.0], "relearn": [10.0], "retention": 0.9, "max_ivl": 36500},
    {"name": "three-steps", "learn": [1.0, 10.0, 60.0], "relearn": [5.0, 20.0], "retention": 0.85, "max_ivl": 36500},
    {"name": "no-steps", "learn": [], "relearn": [], "retention": 0.9, "max_ivl": 36500},
    {"name": "day-step-low-max", "learn": [10.0, 1440.0], "relearn": [10.0], "retention": 0.95, "max_ivl": 30},
]

MEMORY = [(0.2, 7.0), (2.3, 5.3), (9.0, 3.0)]
REVIEW_S = [0.5, 3.0, 15.0, 80.0, 400.0]
REVIEW_D = [2.0, 5.5, 9.0]
# Seconds since the last review. Partial days check Anki's day counting.
REVIEW_AGO = [0, 3 * 3600, 20 * 3600, 30 * 3600, 4 * DAY, 20 * DAY + 5 * 3600, 150 * DAY]


FSRS6_DEFAULT = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
    1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
]


def describe(state):
    which = state.WhichOneof("kind")
    s = getattr(state, which)
    inner = s.WhichOneof("kind")
    s = getattr(s, inner)
    out = {"kind": inner}
    if inner == "relearning":
        out["secs"] = s.learning.scheduled_secs
        out["remaining_steps"] = s.learning.remaining_steps
        out["review_days"] = s.review.scheduled_days
        out["lapses"] = s.review.lapses
        ms = s.learning.memory_state
    elif inner == "learning":
        out["secs"] = s.scheduled_secs
        out["remaining_steps"] = s.remaining_steps
        ms = s.memory_state
    else:
        out["days"] = s.scheduled_days
        out["lapses"] = s.lapses
        ms = s.memory_state
    out["s"] = ms.stability
    out["d"] = ms.difficulty
    return out


def main():
    tmp = tempfile.mkdtemp()
    col = Collection(os.path.join(tmp, "parity.anki2"))
    col.set_config("fsrs", True)
    model = col.models.by_name("Basic")
    now = int(time.time())
    today = col.sched.today
    timing = col._backend.sched_timing_today()
    out = {
        "anki_version": anki.buildinfo.version,
        "tz": os.environ.get("TZ", ""),
        "now": now,
        "next_day_at": timing.next_day_at,
        "cases": [],
    }

    def fresh():
        n = col.new_note(model)
        n["Front"] = "x"
        col.add_note(n, 1)
        return n.cards()[0]

    def states(card):
        col.update_card(card)
        st = col._backend.get_scheduling_states(card.id)
        return {k: describe(getattr(st, k)) for k in ("again", "hard", "good", "easy")}

    for cfg in CONFIGS:
        conf = col.decks.config_dict_for_deck_id(1)
        conf["new"]["delays"] = cfg["learn"]
        conf["lapse"]["delays"] = cfg["relearn"]
        conf["desiredRetention"] = cfg["retention"]
        conf["rev"]["maxIvl"] = cfg["max_ivl"]
        # Set the default FSRS-6 params explicitly. With the list left empty,
        # Anki 25.09 turns FSRS short-term scheduling off; main treats empty as
        # "use defaults" and allows it. Explicit params behave the same in both.
        conf["fsrsParams6"] = FSRS6_DEFAULT
        col.decks.update_config(conf)
        cases = []

        cases.append({"card": {"state": 0, "s": 0, "d": 0, "ago": None, "ivl": 0, "remaining": 0, "reps": 0, "lapses": 0}, "out": states(fresh())})

        for remaining in range(len(cfg["learn"]), 0, -1):
            for s, d in MEMORY:
                c = fresh()
                c.type, c.queue, c.left, c.due = 1, 1, remaining, now
                c.reps = 1 + len(cfg["learn"]) - remaining
                c.memory_state = FsrsMemoryState(stability=s, difficulty=d)
                c.last_review_time = now - 60
                cases.append({"card": {"state": 1, "s": s, "d": d, "ago": 60, "ivl": 0, "remaining": remaining, "reps": c.reps, "lapses": 0}, "out": states(c)})

        for s in REVIEW_S:
            for d in REVIEW_D:
                for ago in REVIEW_AGO:
                    ivl = max(1, round(s))
                    c = fresh()
                    c.type, c.queue, c.ivl = 2, 2, ivl
                    c.due = today + ivl - ago // DAY
                    c.reps, c.lapses = 5, 1
                    c.memory_state = FsrsMemoryState(stability=s, difficulty=d)
                    c.last_review_time = now - ago
                    cases.append({"card": {"state": 2, "s": s, "d": d, "ago": ago, "ivl": ivl, "remaining": 0, "reps": 5, "lapses": 1}, "out": states(c)})

        for remaining in range(len(cfg["relearn"]), 0, -1):
            for s, d in MEMORY:
                c = fresh()
                c.type, c.queue, c.left, c.due, c.ivl = 3, 1, remaining, now, 2
                c.reps, c.lapses = 8, 2
                c.memory_state = FsrsMemoryState(stability=s, difficulty=d)
                c.last_review_time = now - 600
                cases.append({"card": {"state": 3, "s": s, "d": d, "ago": 600, "ivl": 2, "remaining": remaining, "reps": 8, "lapses": 2}, "out": states(c)})

        out["cases"].append({"config": cfg, "cases": cases})

    col.close()
    json.dump(out, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main()
