"""Named text cleaners: Python twins of extension/core/preprocess/text-cleaners.js.

A model package that sets input.field_cleaner = "<id>" has each field (subject, body) cleaned by
that function before the template joins them, in Python (export, parity) and in the extension.

is675-email-clean/1 is Arham's clean_text from IS675_Email_Prep_and_Classic_ML.ipynb, copied
unchanged. Do not edit it: the exported models were trained on exactly this function.
"""
import html
import re

# --- copied from the notebook cell "Cleaning" (IS675_Email_Prep_and_Classic_ML.ipynb) -----------
URL_STRICT = re.compile(r"(?:https?://|www\.)[^\s<>\"']+", re.I)
URL_SPACED = re.compile(r"(?:https?\s:\s/\s/\s|www\s\.\s)\S+(?:\s[./\-_?=&~%#:]\s\S+)*", re.I)
EMAIL_STRICT = re.compile(r"[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)+")
EMAIL_SPACED = re.compile(r"[\w.+\-]+\s@\s[\w\-]+(?:\s\.\s[\w\-]+)*")
MONEY = re.compile(r"[$£€]\s?\d[\d,.\s]*\d|[$£€]\s?\d|\b\d[\d,.]*\s?(?:usd|dollars?|euros?|pounds?)\b", re.I)
HTML_TAG = re.compile(r"<\s*/?\s*[a-z][a-z0-9]*[^<>]{0,300}>", re.I)
CONTRACTION = re.compile(r"\s*'\s*(s|t|re|ve|ll|d|m)\b")
NUMBER = re.compile(r"\d+")
NON_WORD = re.compile(r"[^a-z\s]")
SPACES = re.compile(r"\s+")


def clean_text(text: str) -> str:
    t = html.unescape(str(text))
    t = HTML_TAG.sub(" ", t)
    t = URL_SPACED.sub(" urltoken ", t)
    t = URL_STRICT.sub(" urltoken ", t)
    t = EMAIL_SPACED.sub(" emailtoken ", t)
    t = EMAIL_STRICT.sub(" emailtoken ", t)
    t = MONEY.sub(" moneytoken ", t)
    t = t.lower()
    t = CONTRACTION.sub(r"\1", t)
    t = NUMBER.sub(" numtoken ", t)
    t = NON_WORD.sub(" ", t)
    return SPACES.sub(" ", t).strip()
# -------------------------------------------------------------------------------------------------

FIELD_CLEANERS = {"is675-email-clean/1": clean_text}
