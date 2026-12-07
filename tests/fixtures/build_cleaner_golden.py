"""Golden file for the named text cleaners: Python output (models/export/text_cleaners.py) that the
JS twin (extension/core/preprocess/text-cleaners.js) must reproduce exactly.

    python3 -I tests/fixtures/build_cleaner_golden.py
"""
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "models", "export"))
from text_cleaners import FIELD_CLEANERS  # noqa: E402

PIECES = ['http://x.example/a?b=1', 'HTTPS://Pay-Pal.cu.cc/login?id=12.', 'www.enron.com', 'http : / / www . enron . com / hr',
          'WWW . x . com', 'a.b+c@d-e.co.uk', 'joe @ enron . com', '$5,000', '$ 5 , 000 , 000 . 00 usd', '10 Dollars', '€5', '£ 3',
          '5 euros!', '12usd', '<a href="x">', '</ TD >', '<br/>', '<İmg>', '< 3', '&amp;', '&lt;b&gt;', '&#65;', '&#x80;', '&#0;',
          '&#xD800;', '&notit;', '&AMP', '&ampx;', '&#99999999;', '& ;', "don't", "don ' t", "it's", "we ' ll", "I'M", "rock'n'roll",
          '３', '٣', '１２３', 'Ⅻ', '²', 'İ', 'ı', 'ſ', 'K', 'Σ', 'ΑΣ ', 'straße', '日本語', 'ﬁ', 'é', 'é', '\x1c', '\x85',
          '﻿', ' ', ' ', '　', '\t', '\n', ' ', '  ', '!', '?', '.', ',', '-', '_', "'", '"', '@', '#', '%', '&',
          '<', '>', '/', ':', ';', '=', 'hello', 'World', 'URGENT', 'Verify', 'account', 'numtoken', '_x_', 'a_b', 'ab12cd', 'x1',
          '\U0001F600']
HANDPICKED = ['Please visit http : / / www . enron . com / hr for more . thanks', 'Click http://paypal-secure.cu.cc/login?id=12. Now!',
              'you won $ 5 , 000 , 000 . 00 usd', "that ' s great , don't wait", '', '   ', 'Re: Fwd: <b>Hi</b> &nbsp;there']

rng = random.Random(675)
cases = HANDPICKED + [''.join(rng.choice(PIECES) + rng.choice(['', ' ', '', '\n']) for _ in range(rng.randint(0, 25)))
                      for _ in range(1500)]
golden = {cid: [{"in": c, "out": fn(c)} for c in cases] for cid, fn in FIELD_CLEANERS.items()}
path = os.path.join(HERE, "text-cleaner-golden.json")
with open(path, "w", encoding="utf-8") as f:
    json.dump(golden, f, ensure_ascii=True)
print("wrote", path, {k: len(v) for k, v in golden.items()})
