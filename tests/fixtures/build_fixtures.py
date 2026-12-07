"""Build SELF-TEST FIXTURE model packages and the URL-feature golden file.

These fixtures exist only to exercise the integration path (export -> package -> extension
loader -> parity check -> inference) for each runtime. They are trained on a handful of
synthetic sentences and URLs, are NOT phishing detectors, and are never installed in the
extension by default. Every package is marked "is_test_fixture": true.

Run (needs numpy, scikit-learn, skl2onnx, onnx, torch):
    python tests/fixtures/build_fixtures.py
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "models", "export"))

import numpy as np  # noqa: E402
from preclick_url_features import FEATURES, extract  # noqa: E402
import preclick_export as px  # noqa: E402

OUT = os.path.join(HERE, "models")
rng = np.random.default_rng(675)

# ---------------------------------------------------------------- URL feature golden file
GOLDEN_URLS = [
    "https://northbridge-sso-renewal.example/session/verify?ref=it-desk",
    "https://library.northbridge.example/hours/winter-break",
    "http://192.0.2.44/login.php?user=a&next=%2Fhome",
    "HTTPS://WWW.Example.TEST/Path/To/Page.html#frag",
    "https://user:pw@sub.a.b.example:8443/x?y=1&z=2&w=%41%42",
    "http://[2001:db8::1]/admin",
    "https://xn--bcher-kva.example/caf%C3%A9",
    "example.test/no-scheme?q=1",
    "https://a.example",
    "mailto:someone@example.test",
    "https://survey-rewards-hub.example/claim",
    "https://parcel-redelivery-desk.example/reschedule?id=48213",
    "https://bücher.example/straße",
    "",
]
with open(os.path.join(HERE, "url-features-golden.json"), "w", encoding="utf-8") as f:
    json.dump({"extractor": "preclick-url-v1", "cases": [{"url": u, "features": extract(u)} for u in GOLDEN_URLS]}, f, ensure_ascii=False, indent=1)
print("wrote url-features-golden.json")

# ---------------------------------------------------------------- synthetic data
SUS = [
    ("Verify your account now", "Your mailbox will be suspended. Verify your password at the link below within 24 hours."),
    ("Urgent: payment failed", "We could not process your payment. Update your billing details immediately to avoid closure."),
    ("You won a prize", "Congratulations, claim your reward now by confirming your bank details."),
    ("Security alert", "Unusual sign in detected. Confirm your identity and password now."),
    ("Invoice overdue", "Your invoice is overdue. Pay now using the secure payment link to avoid penalty."),
    ("Password expires today", "Your password expires today. Click to keep your current password."),
    ("Account locked", "Your account has been locked. Verify immediately to restore access."),
    ("Gift card request", "I need you to buy gift cards urgently and send me the codes."),
    ("Final notice", "Final notice: confirm your details now or your account will be closed."),
    ("Wire transfer needed", "Please process an urgent wire transfer today and keep this confidential."),
    ("Mailbox full", "Your mailbox quota is full. Verify now to receive new messages."),
    ("Tax refund", "You are eligible for a tax refund. Submit your bank account to claim."),
]
LEG = [
    ("Team meeting moved", "The weekly meeting moves to Thursday at 3 PM in room 214. Agenda attached."),
    ("Library hours", "The library has reduced hours during winter break. Study rooms stay bookable."),
    ("Course update", "Slides for week 9 are posted. Please read chapter 7 before class."),
    ("Lunch on Friday", "Shall we get lunch after the seminar on Friday? The cafe near the library is fine."),
    ("Project draft", "Here is the draft of our report. Comments welcome before Monday."),
    ("Seminar reminder", "Reminder: the guest seminar on data ethics starts at 4 PM."),
    ("Room booking confirmed", "Your study room booking for Friday afternoon is confirmed."),
    ("Newsletter", "This month: new lab equipment, alumni talks and the spring fair schedule."),
    ("Thanks for the notes", "Thanks for sharing your notes from Tuesday, they were really helpful."),
    ("Office hours", "Office hours this week are Wednesday 10 to 12 in my office."),
    ("Registration opens", "Spring registration opens Monday. Check your holds before then."),
    ("Group photo", "Photos from the department picnic are in the shared folder."),
]
texts = [s + " " + b for s, b in SUS + LEG]
y_email = np.array([1] * len(SUS) + [0] * len(LEG))
email_parity = [{"subject": s, "body": b} for s, b in SUS[:4] + LEG[:4]] + [
    {"subject": "Hello", "body": "Completely unseen words xylophone zebra."},
    {"subject": "", "body": ""},
    {"subject": "Café résumé naïve", "body": "Über straße — unicode text, numbers 2026 and under_scores."},
]

SUS_URLS = [
    "http://192.0.2.10/login.php?acct=1&verify=true", "https://secure-login-verify.example/account/update?id=99",
    "http://paypa1-billing.example/confirm%20details", "https://mail-quota-alert.example/verify?user=a&x=1&y=2",
    "http://a.b.c.d.reset-portal.example/x/y/z?t=123456", "https://bank-security-check.example/auth?session=8392&r=%2F",
    "http://198.51.100.7/owa/auth.html", "https://account-suspended-notice.example/restore?token=a1b2c3d4e5",
    "http://login-microsoft-support.example/verify", "https://gift-claim-now.example/prize?u=1&ref=2&c=3",
]
LEG_URLS = [
    "https://library.northbridge.example/hours", "https://www.northbridge.example/", "https://news.example/world",
    "https://docs.example/guide/intro", "https://shop.example/products/shoes", "https://www.university.example/admissions",
    "https://weather.example/today", "https://maps.example/campus", "https://blog.example/posts/2026/12/notes",
    "https://events.northbridge.example/spring-fair",
]
urls = SUS_URLS + LEG_URLS
url_parity = SUS_URLS[:3] + LEG_URLS[:3] + ["https://northbridge-sso-renewal.example/session/verify?ref=it-desk", "https://library.northbridge.example/hours/winter-break", "http://[2001:db8::1]/admin"]

# ---------------------------------------------------------------- 1. email TF-IDF + LogisticRegression (linear JSON)
from sklearn.feature_extraction.text import TfidfVectorizer  # noqa: E402
from sklearn.linear_model import LogisticRegression  # noqa: E402
from sklearn.preprocessing import StandardScaler  # noqa: E402
from sklearn.ensemble import RandomForestClassifier  # noqa: E402

vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, strip_accents="unicode", stop_words="english")
Xe = vec.fit_transform(texts)
lr = LogisticRegression(C=10, max_iter=1000).fit(Xe, y_email)
px.export_sklearn_text_linear(
    vec, lr, out_dir=os.path.join(OUT, "fixture-email-linear"), package_id="fixture-email-linear",
    name="SELF-TEST FIXTURE: email TF-IDF + LogReg (synthetic, not a phishing model)", owner="integration tests",
    dataset_id="synthetic-fixture", split_id="none", template="{subject} {body}",
    class_meaning={0: "legitimate", 1: "suspicious"}, class_order_confirmed_by="fixture builder",
    threshold=0.5, threshold_provided_by="fixture builder", parity_inputs=email_parity, is_test_fixture=True,
    notes="Synthetic self-test fixture. Exercises the linear JSON runtime and TF-IDF parity.")

# ---------------------------------------------------------------- 2. URL-only features + scaler + LR, PhiUSIIL-style ORIGINAL encoding (1 = legitimate)
Xu = np.array([[extract(u)[f] for f in FEATURES] for u in urls], dtype=float)
y_url_original = np.array([0] * len(SUS_URLS) + [1] * len(LEG_URLS))  # 0 = phishing, 1 = legitimate (UCI PhiUSIIL encoding)
sc = StandardScaler().fit(Xu)
lr_u = LogisticRegression(C=1.0, max_iter=1000).fit(sc.transform(Xu), y_url_original)
px.export_sklearn_features_linear(
    lr_u, FEATURES, scaler=sc, out_dir=os.path.join(OUT, "fixture-url-linear"), package_id="fixture-url-linear",
    name="SELF-TEST FIXTURE: URL-only LogReg (synthetic, not a phishing model)", owner="integration tests",
    dataset_id="synthetic-fixture", split_id="none", feature_set="url_only", input_kind="url_features",
    class_meaning={0: "suspicious", 1: "legitimate"},  # original PhiUSIIL encoding: score must be flipped
    class_order_confirmed_by="fixture builder", threshold=0.6, threshold_provided_by="fixture builder",
    parity_inputs=url_parity, is_test_fixture=True,
    notes="Trained with PhiUSIIL's original 0 = phishing encoding to exercise class-order handling.")

# ---------------------------------------------------------------- 3. URL-only RandomForest via skl2onnx, no threshold
rf = RandomForestClassifier(n_estimators=15, max_depth=4, random_state=0).fit(Xu.astype(np.float32), 1 - y_url_original)
px.export_sklearn_features_onnx(
    rf, FEATURES, out_dir=os.path.join(OUT, "fixture-url-rf-onnx"), package_id="fixture-url-rf-onnx",
    name="SELF-TEST FIXTURE: URL-only RandomForest ONNX (synthetic, not a phishing model)", owner="integration tests",
    dataset_id="synthetic-fixture", split_id="none", feature_set="url_only", input_kind="url_features",
    class_meaning={0: "legitimate", 1: "suspicious"}, class_order_confirmed_by="fixture builder",
    threshold=None, parity_inputs=url_parity, is_test_fixture=True,
    notes="No threshold on purpose: the extension must show the score without a decision.")

# ---------------------------------------------------------------- 4. URL+website model on a stored feature record (cannot run before a click)
FULL = FEATURES + ["HasPasswordField", "HasExternalFormSubmit", "NoOfExternalRef", "LineOfCode"]
page = np.column_stack([
    np.r_[np.ones(len(SUS_URLS)), rng.integers(0, 2, len(LEG_URLS)) * 0],
    np.r_[np.ones(len(SUS_URLS)), np.zeros(len(LEG_URLS))],
    np.r_[rng.integers(0, 4, len(SUS_URLS)), rng.integers(5, 30, len(LEG_URLS))],
    np.r_[rng.integers(50, 300, len(SUS_URLS)), rng.integers(500, 3000, len(LEG_URLS))],
]).astype(float)
Xf = np.hstack([Xu, page])
scf = StandardScaler().fit(Xf)
lr_f = LogisticRegression(max_iter=2000).fit(scf.transform(Xf), 1 - y_url_original)
rec_parity = [{n: float(v) for n, v in zip(FULL, row)} for row in Xf[[0, 1, 12, 13]]]
px.export_sklearn_features_linear(
    lr_f, FULL, scaler=scf, out_dir=os.path.join(OUT, "fixture-website-full"), package_id="fixture-website-full",
    name="SELF-TEST FIXTURE: URL+website LogReg (synthetic, not a phishing model)", owner="integration tests",
    dataset_id="synthetic-fixture", split_id="none", feature_set="url_and_website", input_kind="feature_record",
    class_meaning={0: "legitimate", 1: "suspicious"}, class_order_confirmed_by="fixture builder",
    threshold=0.5, threshold_provided_by="fixture builder", parity_inputs=rec_parity, is_test_fixture=True,
    notes="Needs page features: must be unavailable in Outlook, usable only with a preloaded record in the simulation.")

# ---------------------------------------------------------------- 5. PyTorch text model -> ONNX
import re  # noqa: E402
import torch  # noqa: E402
import torch.nn as nn  # noqa: E402

torch.manual_seed(675)
tok = re.compile(r"(?u)\b\w+\b")
vocab = {"<pad>": 0, "<unk>": 1}
for t in texts:
    for w in tok.findall(t.lower()):
        vocab.setdefault(w, len(vocab))
MAXLEN = 32


class TinyText(nn.Module):
    def __init__(self, n):
        super().__init__()
        self.emb = nn.Embedding(n, 16, padding_idx=0)
        self.out = nn.Linear(16, 2)

    def forward(self, ids):
        mask = (ids != 0).float().unsqueeze(-1)
        pooled = (self.emb(ids) * mask).sum(1) / mask.sum(1).clamp(min=1.0)
        return self.out(pooled)


def ids_for(text):
    ids = [vocab.get(w, 1) for w in tok.findall(text.lower())][:MAXLEN]
    return ids + [0] * (MAXLEN - len(ids))


net = TinyText(len(vocab))
opt = torch.optim.Adam(net.parameters(), lr=0.05)
X = torch.tensor([ids_for(t) for t in texts])
Y = torch.tensor(y_email)
for _ in range(60):
    opt.zero_grad()
    loss = nn.functional.cross_entropy(net(X), Y)
    loss.backward()
    opt.step()
px.export_pytorch_text_onnx(
    net, vocab, out_dir=os.path.join(OUT, "fixture-email-torch-onnx"), package_id="fixture-email-torch-onnx",
    name="SELF-TEST FIXTURE: email PyTorch embedding model (synthetic, not a phishing model)", owner="integration tests",
    dataset_id="synthetic-fixture", split_id="none", template="{subject} {body}", max_length=MAXLEN, pad_id=0, unk_id=1,
    class_meaning={0: "legitimate", 1: "suspicious"}, class_order_confirmed_by="fixture builder",
    parity_inputs=email_parity, output_kind="logits", threshold=0.5, threshold_provided_by="fixture builder",
    is_test_fixture=True, notes="Exercises the PyTorch -> ONNX -> onnxruntime-web path with a word-vocabulary tokenizer.")

index = {"packages": [f"{d}/package.json" for d in ["fixture-email-linear", "fixture-email-torch-onnx", "fixture-url-linear", "fixture-url-rf-onnx", "fixture-website-full"]]}
with open(os.path.join(OUT, "index.json"), "w") as f:
    json.dump(index, f, indent=1)
print("wrote fixtures index")
