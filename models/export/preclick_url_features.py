"""Pre-click URL features ("preclick-url-v1"), Python twin of
extension/core/preprocess/url-features.js. Keep the two identical.

Computed only from the URL string; nothing is fetched. Use this module to compute training
features for a URL-only model that should run in the extension before a click:

    from preclick_url_features import extract, FEATURES
    X = [[extract(u)[f] for f in FEATURES] for u in df["URL"]]

The PhiUSIIL CSV stores precomputed columns with similar names, but they do not always match
values recomputed from the URL string (see docs/phiusiil-url-feature-findings.md). A model
trained on the stored columns cannot be given identical inputs before a click.
"""
import math
import re

EXTRACTOR_ID = "preclick-url-v1"

FEATURES = [
    "URLLength", "DomainLength", "IsDomainIP", "TLDLength", "NoOfSubDomain",
    "HasObfuscation", "NoOfObfuscatedChar", "ObfuscationRatio",
    "NoOfLettersInURL", "LetterRatioInURL", "NoOfDegitsInURL", "DegitRatioInURL",
    "NoOfEqualsInURL", "NoOfQMarkInURL", "NoOfAmpersandInURL",
    "NoOfOtherSpecialCharsInURL", "SpacialCharRatioInURL", "IsHTTPS",
]

_IPV4 = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
_SCHEME = re.compile(r"^([a-z][a-z0-9+.-]*)://")
_OBF = re.compile(r"%[0-9a-f]{2}")


def round3(x):
    """Round half up to 3 decimals (same formula as the JavaScript twin)."""
    return math.floor(x * 1000 + 0.5) / 1000


def split_url(raw):
    url = str(raw).strip().lower()
    m = _SCHEME.match(url)
    scheme = m.group(1) if m else ""
    after = url[m.end():] if m else url
    authority = re.split(r"[/?#]", after, maxsplit=1)[0]
    at = authority.rfind("@")
    if at >= 0:
        authority = authority[at + 1:]
    if authority.startswith("["):
        host = authority[: authority.find("]") + 1]
    else:
        host = authority.split(":", 1)[0]
    return url, scheme, after, host


def extract(raw):
    url, scheme, after, host = split_url(raw)
    n = len(url)
    if host.startswith("["):
        tld = ""
        is_ip = True
    else:
        tld = host.split(".")[-1]
        is_ip = bool(_IPV4.match(host))
    letters = digits = eq = qm = amp = other = 0
    for c in url:
        if "0" <= c <= "9":
            digits += 1
        elif c == "=":
            eq += 1
        elif c == "?":
            qm += 1
        elif c == "&":
            amp += 1
    for c in after:
        if "a" <= c <= "z":
            letters += 1
        elif not ("0" <= c <= "9") and c not in "=?&":
            other += 1
    obf = len(_OBF.findall(url))
    ratio = (lambda a: round3(a / n)) if n > 0 else (lambda a: 0)
    return {
        "URLLength": n,
        "DomainLength": len(host),
        "IsDomainIP": 1 if is_ip else 0,
        "TLDLength": len(tld),
        "NoOfSubDomain": max(0, host.count(".") - 1),
        "HasObfuscation": 1 if obf > 0 else 0,
        "NoOfObfuscatedChar": obf,
        "ObfuscationRatio": ratio(obf),
        "NoOfLettersInURL": letters,
        "LetterRatioInURL": ratio(letters),
        "NoOfDegitsInURL": digits,
        "DegitRatioInURL": ratio(digits),
        "NoOfEqualsInURL": eq,
        "NoOfQMarkInURL": qm,
        "NoOfAmpersandInURL": amp,
        "NoOfOtherSpecialCharsInURL": other,
        "SpacialCharRatioInURL": ratio(other),
        "IsHTTPS": 1 if scheme == "https" else 0,
    }
