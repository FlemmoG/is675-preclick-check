"""Build extension model packages from Arham's email export (IS675_email_models_export/export).

    python models/export/build_arham_email_packages.py <path to .../export> [extension/models]

Needs: numpy, scikit-learn, joblib, torch, onnx. Arham trained with scikit-learn 1.6.1 / torch 2.14.

What it does, and refuses to do:
  * Loads the pickled objects with an allowlist (only numpy / scipy / scikit-learn classes), so a
    pickle cannot run other code. PyTorch weights load with weights_only=True.
  * Never retrains or changes a model. It re-scores Arham's 20 held-out examples and stops if any
    score differs from the one in his info.json, or if the cleaned text / token ids differ.
  * Writes Logistic Regression (best classical model) and CNN 1D (best PyTorch model) as packages.
    Threshold stays null: Arham's notebook did not choose one.
"""
import importlib.util
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from preclick_export import export_sklearn_text_linear, export_pytorch_text_onnx, build_text  # noqa: E402

CLEANER = "is675-email-clean/1"
TEMPLATE = "{subject} {body}"          # notebook: (clean_text(subject) + ' ' + clean_text(body)).strip()
DATASET_ID = "is675-email-6-sources (CEAS_08, Enron, Ling, Nazario, Nigerian_Fraud, SpamAssasin)"
SPLIT_ID = "test (70/15/15 group split by near-duplicate campaign, seed 42)"
CLASS_MEANING = {0: "legitimate", 1: "suspicious"}
CONFIRMED_BY = "Arham (info.json label_meaning: 1 = phishing/spam/fraud, 0 = legitimate; labels not flipped)"


def safe_joblib_load(path):
    import joblib
    import joblib.numpy_pickle as jnp
    allowed_prefixes = ("sklearn.", "numpy", "scipy.", "joblib.numpy_pickle", "collections", "copyreg", "_codecs")
    allowed_builtins = {"dict", "list", "tuple", "set", "frozenset", "slice", "float", "int", "str", "bytes", "bytearray", "complex"}
    original = jnp.NumpyUnpickler.find_class

    def find_class(self, module, name):
        if not (module.startswith(allowed_prefixes) or (module == "builtins" and name in allowed_builtins)):
            raise RuntimeError(f"{path}: refusing to load {module}.{name}")
        return original(self, module, name)

    jnp.NumpyUnpickler.find_class = find_class
    try:
        return joblib.load(path)
    finally:
        jnp.NumpyUnpickler.find_class = original


def parity_inputs(examples, repo):
    """Arham's 20 held-out emails + the Campus Mail seed messages + edge cases (long, HTML, money)."""
    out = [{"subject": e["raw_input"]["subject"], "body": e["raw_input"]["body"]} for e in examples]
    seeds = json.load(open(os.path.join(repo, "mailbox", "seed", "messages.json"), encoding="utf-8"))
    for m in seeds if isinstance(seeds, list) else seeds.get("messages", []):
        out.append({"subject": m.get("subject", ""), "body": m.get("body", "")})
    long_body = " ".join(["Please review the attached quarterly report and confirm your account details."] * 60)
    out += [
        {"subject": "", "body": ""},
        {"subject": "URGENT: verify your password now!!!", "body": ""},
        {"subject": "Re: lunch", "body": long_body},
        {"subject": "Invoice &amp; payment", "body": "<p>You won $5,000,000.00 USD</p> visit http://pay.example/login or mail a.b@c.example. Don't wait."},
    ]
    return out


def main(export_dir, out_dir):
    repo = os.path.normpath(os.path.join(HERE, "..", ".."))
    sys.path.insert(0, HERE)
    from text_cleaners import clean_text

    # ---------------------------------------------------------------- Logistic Regression
    lr_dir = os.path.join(export_dir, "email_logistic_regression")
    info = json.load(open(os.path.join(lr_dir, "info.json"), encoding="utf-8"))
    clf = safe_joblib_load(os.path.join(lr_dir, "model.joblib"))
    tfidf = safe_joblib_load(os.path.join(lr_dir, "tfidf_vectorizer.joblib"))
    assert list(clf.classes_) == [0, 1], clf.classes_
    for e in info["examples"]:
        text = build_text(TEMPLATE, e["raw_input"]["subject"], e["raw_input"]["body"], CLEANER, True)
        assert text == e["model_input"]["text_clean"], f"cleaned text differs for email {e['email_id']}"
        p = clf.predict_proba(tfidf.transform([text]))[0][1]
        assert abs(p - e["probabilities"]["1_phishing"]) < 1e-6, f"LR score differs for email {e['email_id']}"
    print("Logistic Regression: 20/20 of Arham's cleaned texts and scores reproduced")
    inputs = parity_inputs(info["examples"], repo)
    m = info["test_metrics_reported"]
    export_sklearn_text_linear(
        tfidf, clf, out_dir=os.path.join(out_dir, "arham-email-logreg"),
        package_id="arham-email-logreg-v1", name="Logistic Regression (TF-IDF)", owner="Arham",
        algorithm="LogisticRegression (C=1000) on TF-IDF word 1-2 grams",
        dataset_id=DATASET_ID, split_id=SPLIT_ID, template=TEMPLATE,
        field_cleaner=CLEANER, strip_joined=True,
        class_meaning=CLASS_MEANING, class_order_confirmed_by=CONFIRMED_BY,
        threshold=None, parity_inputs=inputs,
        notes=(f"Reported held-out test: accuracy {m['accuracy']:.4f}, F1 {m['f1']:.4f}, ROC-AUC {m['roc_auc']:.4f}. "
               "Scores are not calibrated. No threshold was chosen in the notebook. "
               "Recall on a phishing source never seen in training (Nazario held out) dropped from 97.4% to 65.2% (notebook)."),
    )

    # ---------------------------------------------------------------- PyTorch CNN 1D
    import torch
    cnn_dir = os.path.join(export_dir, "email_pytorch_cnn_1d")
    cinfo = json.load(open(os.path.join(cnn_dir, "info.json"), encoding="utf-8"))
    spec = importlib.util.spec_from_file_location("arham_model_class", os.path.join(cnn_dir, "model_class.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    model = mod.TextCNN(**cinfo["constructor_kwargs"])
    model.load_state_dict(torch.load(os.path.join(cnn_dir, "model_state_dict.pt"), map_location="cpu", weights_only=True))
    model.eval()
    vocab = json.load(open(os.path.join(cnn_dir, "vocab.json"), encoding="utf-8"))
    tok = cinfo["tokenizer"]
    max_len, pad, unk = tok["max_len"], tok["pad_id"], tok["unk_id"]
    with torch.no_grad():
        for e in cinfo["examples"]:
            text = build_text(TEMPLATE, e["raw_input"]["subject"], e["raw_input"]["body"], CLEANER, True)
            assert text == e["model_input"]["text_clean"]
            ids = [vocab.get(w, unk) for w in text.split()[:max_len]]
            ids = ids + [pad] * (max_len - len(ids))
            assert ids == e["model_input"]["token_ids"], f"token ids differ for email {e['email_id']}"
            p = float(torch.sigmoid(model(torch.tensor([ids]))[0]))
            assert abs(p - e["probabilities"]["1_phishing"]) < 1e-5, f"CNN score differs for email {e['email_id']}: {p}"
    print("CNN 1D: 20/20 of Arham's token ids and scores reproduced")
    c = cinfo["test_metrics_reported"]
    export_pytorch_text_onnx(
        model, vocab, out_dir=os.path.join(out_dir, "arham-email-cnn1d"),
        package_id="arham-email-cnn1d-v1", name="CNN 1D (PyTorch)", owner="Arham",
        algorithm="TextCNN: embeddings 128, filters 3/4/5 x 128, max-pool",
        dataset_id=DATASET_ID, split_id=SPLIT_ID, template=TEMPLATE,
        field_cleaner=CLEANER, strip_joined=True,
        max_length=max_len, pad_id=pad, unk_id=unk, lowercase=False, token_pattern=r"(?u)\b\w+\b",
        padding="end", truncation="end", output_kind="logit",
        class_meaning=CLASS_MEANING, class_order_confirmed_by=CONFIRMED_BY,
        threshold=None, parity_inputs=parity_inputs(cinfo["examples"], repo),
        notes=(f"Reported held-out test: accuracy {c['accuracy']:.4f}, F1 {c['f1']:.4f}, ROC-AUC {c['roc_auc']:.4f}. "
               "Scores are not calibrated. No threshold was chosen in the notebook. "
               "Recall on a phishing source never seen in training (Nazario held out) dropped from 96.5% to 65.5% (notebook)."),
    )


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "..", "..", "extension", "models"))
