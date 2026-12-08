"""Export trained models as Pre-Click Check model packages ("preclick.model-package/1").

The extension can only run a model when it can reproduce the model's preprocessing exactly.
Every exporter below therefore:
  * writes the preprocessing as declarative config (no Python callables),
  * records the model's raw class order and what each class means,
  * computes parity examples with the *original Python model*; the extension re-scores them
    and refuses the model if any score differs.

Typical use (Arham, email TF-IDF + LogisticRegression):

    from preclick_export import export_sklearn_text_linear
    export_sklearn_text_linear(
        vectorizer, clf, out_dir="extension/models/email-tfidf-logreg",
        package_id="email-tfidf-logreg-v1", name="TF-IDF + Logistic Regression",
        owner="Arham", dataset_id="<agreed dataset id>", split_id="<agreed split id>",
        template="{subject} {body}",              # exactly how the notebook joined the fields
        class_meaning={0: "legitimate", 1: "suspicious"},
        class_order_confirmed_by="Arham",
        threshold=None,                             # or 0.5 only if Arham chose it explicitly
        parity_inputs=[{"subject": s, "body": b} for s, b in held_out_examples[:20]],
    )

See models/MODEL_PACKAGE_CONTRACT.md for every field.
"""
from __future__ import annotations

import base64
import hashlib
import json
import math
import os
from typing import Any, Iterable

CONTRACT_VERSION = "preclick.model-package/1"
SUPPORTED_TOKEN_PATTERNS = {r"(?u)\b\w\w+\b", r"(?u)\b\w+\b", r"\b\w\w+\b", r"\b\w+\b"}


class ExportError(ValueError):
    pass


# ----------------------------------------------------------------------------- helpers
def _meaning_list(raw_classes, class_meaning):
    meaning = []
    for c in raw_classes:
        key = c.item() if hasattr(c, "item") else c
        if key not in class_meaning:
            raise ExportError(f"class_meaning has no entry for raw class {key!r}; raw classes are {list(raw_classes)!r}")
        m = class_meaning[key]
        if m not in ("legitimate", "suspicious"):
            raise ExportError("class_meaning values must be 'legitimate' or 'suspicious'")
        meaning.append(m)
    if sorted(meaning) != ["legitimate", "suspicious"]:
        raise ExportError(f"Exactly one class must be 'suspicious' and one 'legitimate', got {meaning}")
    return meaning


def safe_joblib_load(path):
    """joblib.load that refuses any pickled class outside numpy/scipy/scikit-learn."""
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


def _threshold(threshold, threshold_provided_by):
    if threshold is None:
        return None
    if not (isinstance(threshold, (int, float)) and 0 <= threshold <= 1 and math.isfinite(threshold)):
        raise ExportError("threshold must be a number from 0 to 1 (on the exported suspicious-class score)")
    if not threshold_provided_by:
        raise ExportError("threshold_provided_by is required when a threshold is given")
    return {"value": float(threshold), "provided_by": threshold_provided_by, "same_direction_and_scale_confirmed": True}


def _base(*, package_id, name, family, algorithm, owner, version, task, dataset_id, split_id,
          feature_set, raw_classes, class_meaning, score_source, calibrated, calibration_confirmed_by,
          threshold, threshold_provided_by, class_order_confirmed_by, explanation, notes):
    meaning = _meaning_list(raw_classes, class_meaning)
    return {
        "contract_version": CONTRACT_VERSION,
        "package_id": package_id,
        "model": {"name": name, "family": family, "algorithm": algorithm, "owner": owner, "version": version},
        "task": task,
        "dataset": {"dataset_id": dataset_id, "split_id": split_id,
                    "positive_class": "suspicious (phishing, spam, fraud)" if task == "email" else "suspicious (phishing)"},
        "feature_set": feature_set,
        "output": {
            "raw_classes": [c.item() if hasattr(c, "item") else c for c in raw_classes],
            "raw_class_meaning": meaning,
            "score_source": score_source,
            "higher_is_suspicious": True,
            "calibrated": bool(calibrated),
            "calibration_confirmed_by": calibration_confirmed_by,
        },
        "threshold": _threshold(threshold, threshold_provided_by),
        "explanation": {"method": explanation},
        "verification": {"class_order_confirmed_by": class_order_confirmed_by or "", "parity_tolerance": 1e-4, "parity_examples": []},
        "notes": notes,
    }


def build_text(template: str, subject: str, body: str, field_cleaner: str | None = None, strip_joined: bool = False) -> str:
    # Same as buildModelText in extension/core/preprocess/text.js: optional named cleaner on each
    # field, single-pass template substitution, optional str.strip().
    import re
    if field_cleaner:
        from text_cleaners import FIELD_CLEANERS
        if field_cleaner not in FIELD_CLEANERS:
            raise ExportError(f"Unknown field_cleaner {field_cleaner!r}; known: {sorted(FIELD_CLEANERS)}")
        clean = FIELD_CLEANERS[field_cleaner]
        subject, body = clean(subject or ""), clean(body or "")
    text = re.sub(r"\{(subject|body)\}", lambda m: (subject or "") if m.group(1) == "subject" else (body or ""), template)
    return text.strip() if strip_joined else text


def _text_input(template, field_cleaner, strip_joined):
    cfg = {"fields": ["subject", "body"], "template": template}
    if field_cleaner:
        cfg["field_cleaner"] = field_cleaner
    if strip_joined:
        cfg["strip_joined"] = True
    return cfg


def write_package(pkg: dict, out_dir: str, artifact: bytes | None = None, artifact_name: str = "model.onnx") -> str:
    os.makedirs(out_dir, exist_ok=True)
    if artifact is not None:
        with open(os.path.join(out_dir, artifact_name), "wb") as f:
            f.write(artifact)
        pkg["runtime"]["artifact"] = {"path": artifact_name, "sha256": hashlib.sha256(artifact).hexdigest()}
    path = os.path.join(out_dir, "package.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(pkg, f, ensure_ascii=False)
    print(f"Wrote {path}  ({len(pkg['verification']['parity_examples'])} parity examples)")
    print("Next: list it in extension/models/index.json and run `npm run models:verify`.")
    return path


def _vectorizer_config(v) -> dict:
    from sklearn.feature_extraction.text import CountVectorizer, TfidfVectorizer
    if not isinstance(v, CountVectorizer):
        raise ExportError("Only CountVectorizer / TfidfVectorizer are supported (HashingVectorizer has no vocabulary).")
    if callable(v.analyzer) or v.tokenizer is not None or v.preprocessor is not None:
        raise ExportError("Custom analyzer/tokenizer/preprocessor functions cannot run in the extension. "
                          "Apply that cleaning before fitting with a rule the extension also applies, or ask for an adapter.")
    if v.analyzer not in ("word", "char", "char_wb"):
        raise ExportError(f"analyzer={v.analyzer!r} is not supported")
    if v.analyzer == "word" and v.token_pattern not in SUPPORTED_TOKEN_PATTERNS:
        raise ExportError(f"token_pattern {v.token_pattern!r} is not supported by the extension")
    if v.strip_accents not in (None, "ascii", "unicode"):
        raise ExportError("strip_accents must be None, 'ascii' or 'unicode'")
    stop = v.get_stop_words()
    cfg = {
        "type": "sklearn_text_vectorizer",
        "analyzer": v.analyzer,
        "lowercase": bool(v.lowercase),
        "token_pattern": v.token_pattern,
        "ngram_range": list(v.ngram_range),
        "strip_accents": v.strip_accents,
        "stop_words": sorted(stop) if stop else None,
        "binary": bool(v.binary),
        "vocabulary": {t: int(i) for t, i in v.vocabulary_.items()},
        "idf": None, "sublinear_tf": False, "norm": None,
    }
    if isinstance(v, TfidfVectorizer):
        cfg["idf"] = v.idf_.tolist() if v.use_idf else None
        cfg["sublinear_tf"] = bool(v.sublinear_tf)
        cfg["norm"] = v.norm
    return cfg


def _check_linear(clf):
    if not hasattr(clf, "coef_") or clf.coef_.shape[0] != 1:
        raise ExportError("Linear export needs a binary linear classifier with coef_ of shape (1, n_features).")
    if not hasattr(clf, "predict_proba"):
        raise ExportError("This classifier has no predict_proba (e.g. LinearSVC). Its decision values are not 0-1 scores; "
                          "export a probability model (e.g. LogisticRegression or CalibratedClassifierCV) instead.")


# ----------------------------------------------------------------------------- exporters
def export_sklearn_text_linear(vectorizer, clf, *, out_dir, package_id, name, owner, dataset_id, split_id,
                               template, class_meaning, class_order_confirmed_by, parity_inputs,
                               threshold=None, threshold_provided_by=None, algorithm=None, version=None,
                               calibrated=False, calibration_confirmed_by=None, notes=None, is_test_fixture=False,
                               field_cleaner=None, strip_joined=False):
    """Email model: Count/TfidfVectorizer + binary linear classifier with predict_proba.

    field_cleaner: id of a cleaning function in text_cleaners.py that the notebook applied to the
    subject and the body separately before joining them (e.g. "is675-email-clean/1").
    strip_joined: the notebook called .strip() on the joined text.
    """
    _check_linear(clf)
    pkg = _base(package_id=package_id, name=name, family="classical_ml", algorithm=algorithm or type(clf).__name__,
                owner=owner, version=version, task="email", dataset_id=dataset_id, split_id=split_id,
                feature_set="email_text", raw_classes=clf.classes_, class_meaning=class_meaning,
                score_source="sigmoid_of_decision", calibrated=calibrated, calibration_confirmed_by=calibration_confirmed_by,
                threshold=threshold, threshold_provided_by=threshold_provided_by,
                class_order_confirmed_by=class_order_confirmed_by, explanation="linear_contributions", notes=notes)
    pkg["input"] = _text_input(template, field_cleaner, strip_joined)
    pkg["preprocessing"] = _vectorizer_config(vectorizer)
    pkg["runtime"] = {"type": "linear", "coefficients": clf.coef_[0].tolist(), "intercept": float(clf.intercept_[0])}
    if is_test_fixture:
        pkg["is_test_fixture"] = True
    pos = pkg["output"]["raw_class_meaning"].index("suspicious")
    for inp in parity_inputs:
        text = build_text(template, inp.get("subject", ""), inp.get("body", ""), field_cleaner, strip_joined)
        p = float(clf.predict_proba(vectorizer.transform([text]))[0][pos])
        pkg["verification"]["parity_examples"].append({"input": {"subject": inp.get("subject", ""), "body_text": inp.get("body", "")}, "expected_score": p})
    return write_package(pkg, out_dir)


def export_sklearn_features_linear(clf, feature_names, *, out_dir, package_id, name, owner, dataset_id, split_id,
                                   feature_set, input_kind, class_meaning, class_order_confirmed_by, parity_inputs,
                                   scaler=None, threshold=None, threshold_provided_by=None, algorithm=None, version=None,
                                   calibrated=False, calibration_confirmed_by=None, notes=None, is_test_fixture=False):
    """Website model on numeric features (optionally after StandardScaler) + binary linear classifier.

    input_kind = "url_features": features are computed by preclick_url_features.extract(url) and
                 parity_inputs are URLs (strings).
    input_kind = "feature_record": features are read from a stored record (e.g. PhiUSIIL columns);
                 parity_inputs are dicts {feature: value}. Such a model can never run in real Outlook.
    """
    _check_linear(clf)
    pkg = _base(package_id=package_id, name=name, family="classical_ml", algorithm=algorithm or type(clf).__name__,
                owner=owner, version=version, task="website", dataset_id=dataset_id, split_id=split_id,
                feature_set=feature_set, raw_classes=clf.classes_, class_meaning=class_meaning,
                score_source="sigmoid_of_decision", calibrated=calibrated, calibration_confirmed_by=calibration_confirmed_by,
                threshold=threshold, threshold_provided_by=threshold_provided_by,
                class_order_confirmed_by=class_order_confirmed_by, explanation="linear_contributions", notes=notes)
    pkg["input"] = _feature_input(input_kind, feature_names)
    pkg["preprocessing"] = {"type": input_kind, "scaler": _scaler_config(scaler)}
    pkg["runtime"] = {"type": "linear", "coefficients": clf.coef_[0].tolist(), "intercept": float(clf.intercept_[0])}
    if is_test_fixture:
        pkg["is_test_fixture"] = True
    pos = pkg["output"]["raw_class_meaning"].index("suspicious")
    for inp in parity_inputs:
        row, example = _feature_row(input_kind, feature_names, inp)
        X = [row] if scaler is None else scaler.transform([row])
        p = float(clf.predict_proba(X)[0][pos])
        pkg["verification"]["parity_examples"].append({"input": example, "expected_score": p})
    return write_package(pkg, out_dir)


def export_sklearn_features_onnx(model, feature_names, *, out_dir, package_id, name, owner, dataset_id, split_id,
                                 feature_set, input_kind, class_meaning, class_order_confirmed_by, parity_inputs,
                                 threshold=None, threshold_provided_by=None, algorithm=None, version=None,
                                 calibrated=False, calibration_confirmed_by=None, notes=None, is_test_fixture=False):
    """Any scikit-learn classifier on numeric features (trees, forests, pipelines with scalers) via skl2onnx."""
    from skl2onnx import convert_sklearn
    from skl2onnx.common.data_types import FloatTensorType
    import numpy as np
    onx = convert_sklearn(model, initial_types=[("features", FloatTensorType([None, len(feature_names)]))],
                          options={id(model): {"zipmap": False}} if hasattr(model, "predict_proba") else None,
                          target_opset={"": 17, "ai.onnx.ml": 3})
    out_names = [o.name for o in onx.graph.output]
    if "probabilities" not in out_names:
        raise ExportError(f"Converted model has no 'probabilities' output (outputs: {out_names}).")
    classes = model.classes_ if hasattr(model, "classes_") else model[-1].classes_
    pkg = _base(package_id=package_id, name=name, family="classical_ml", algorithm=algorithm or type(model).__name__,
                owner=owner, version=version, task="website", dataset_id=dataset_id, split_id=split_id,
                feature_set=feature_set, raw_classes=classes, class_meaning=class_meaning,
                score_source="probabilities", calibrated=calibrated, calibration_confirmed_by=calibration_confirmed_by,
                threshold=threshold, threshold_provided_by=threshold_provided_by,
                class_order_confirmed_by=class_order_confirmed_by, explanation="none", notes=notes)
    pkg["input"] = _feature_input(input_kind, feature_names)
    pkg["preprocessing"] = {"type": input_kind, "scaler": {"type": "none"}}
    pkg["runtime"] = {"type": "onnx", "inputs": [{"name": "features", "role": "features", "dtype": "float32"}], "output": {"name": "probabilities"}}
    if is_test_fixture:
        pkg["is_test_fixture"] = True
    pos = pkg["output"]["raw_class_meaning"].index("suspicious")
    for inp in parity_inputs:
        row, example = _feature_row(input_kind, feature_names, inp)
        p = float(model.predict_proba(np.asarray([row], dtype=np.float32))[0][pos])
        pkg["verification"]["parity_examples"].append({"input": example, "expected_score": p})
    return write_package(pkg, out_dir, onx.SerializeToString())


def export_pytorch_text_onnx(model, vocab: dict, *, out_dir, package_id, name, owner, dataset_id, split_id,
                             template, max_length, pad_id, unk_id, class_meaning, class_order_confirmed_by,
                             parity_inputs, output_kind="logits", raw_classes=(0, 1), lowercase=True,
                             token_pattern=r"(?u)\b\w+\b", padding="end", truncation="end", with_mask=False,
                             threshold=None, threshold_provided_by=None, algorithm=None, version=None,
                             calibrated=False, calibration_confirmed_by=None, notes=None, is_test_fixture=False,
                             field_cleaner=None, strip_joined=False):
    """PyTorch email model fed word-vocabulary token IDs [1, max_length] (and optionally a mask).

    output_kind: "logits" (shape [1, 2], softmax applied in the extension) or "logit" (shape [1, 1],
    sigmoid; refers to raw_classes[1]). If the notebook used a different tokenizer (e.g. a Hugging Face
    WordPiece tokenizer), this exporter does not apply: that tokenizer needs its own adapter.
    """
    import re
    import torch
    if token_pattern not in SUPPORTED_TOKEN_PATTERNS:
        raise ExportError(f"token_pattern {token_pattern!r} is not supported")
    rx = re.compile(token_pattern)

    def tokenize(text):
        t = text.lower() if lowercase else text
        ids = [vocab.get(w, unk_id) for w in rx.findall(t)]
        real = ids[-max_length:] if truncation == "start" else ids[:max_length]
        pad = [pad_id] * (max_length - len(real))
        mask_pad = [0] * (max_length - len(real))
        if padding == "start":
            return pad + real, mask_pad + [1] * len(real)
        return real + pad, [1] * len(real) + mask_pad

    model.eval()
    dummy_ids, dummy_mask = tokenize("export")
    args = (torch.tensor([dummy_ids], dtype=torch.long),) + ((torch.tensor([dummy_mask], dtype=torch.long),) if with_mask else ())
    names = ["token_ids"] + (["attention_mask"] if with_mask else [])
    import io
    buf = io.BytesIO()
    try:
        torch.onnx.export(model, args, buf, input_names=names, output_names=["output"], opset_version=17, dynamo=False)
    except TypeError:
        torch.onnx.export(model, args, buf, input_names=names, output_names=["output"], opset_version=17)
    score_source = "softmax_of_logits" if output_kind == "logits" else "sigmoid_of_logit"
    pkg = _base(package_id=package_id, name=name, family="pytorch", algorithm=algorithm or type(model).__name__,
                owner=owner, version=version, task="email", dataset_id=dataset_id, split_id=split_id,
                feature_set="email_text", raw_classes=list(raw_classes), class_meaning=class_meaning,
                score_source=score_source, calibrated=calibrated, calibration_confirmed_by=calibration_confirmed_by,
                threshold=threshold, threshold_provided_by=threshold_provided_by,
                class_order_confirmed_by=class_order_confirmed_by, explanation="none", notes=notes)
    pkg["input"] = _text_input(template, field_cleaner, strip_joined)
    pkg["preprocessing"] = {"type": "word_vocab_tokenizer", "lowercase": lowercase, "token_pattern": token_pattern,
                            "vocab": vocab, "unk_id": unk_id, "pad_id": pad_id, "max_length": max_length,
                            "padding": padding, "truncation": truncation}
    pkg["runtime"] = {"type": "onnx", "inputs": [{"name": "token_ids", "role": "token_ids", "dtype": "int64"}]
                      + ([{"name": "attention_mask", "role": "attention_mask", "dtype": "int64"}] if with_mask else []),
                      "output": {"name": "output"}}
    if is_test_fixture:
        pkg["is_test_fixture"] = True
    pos = pkg["output"]["raw_class_meaning"].index("suspicious")
    with torch.no_grad():
        for inp in parity_inputs:
            ids, mask = tokenize(build_text(template, inp.get("subject", ""), inp.get("body", ""), field_cleaner, strip_joined))
            a = (torch.tensor([ids]),) + ((torch.tensor([mask]),) if with_mask else ())
            out = model(*a)[0]
            if output_kind == "logits":
                p = float(torch.softmax(out, dim=-1)[pos])
            else:
                p1 = float(torch.sigmoid(out.reshape(-1)[0]))
                p = p1 if pos == 1 else 1 - p1
            pkg["verification"]["parity_examples"].append({"input": {"subject": inp.get("subject", ""), "body_text": inp.get("body", "")}, "expected_score": p})
    return write_package(pkg, out_dir, buf.getvalue())


def _feature_input(input_kind, feature_names):
    if input_kind == "url_features":
        from preclick_url_features import EXTRACTOR_ID, FEATURES
        unknown = [f for f in feature_names if f not in FEATURES]
        if unknown:
            raise ExportError(f"{unknown} are not produced by {EXTRACTOR_ID}. Use input_kind='feature_record' "
                              "for models that need stored/page features (they cannot run before a click).")
        return {"kind": "url_features", "extractor": EXTRACTOR_ID, "feature_names": list(feature_names)}
    if input_kind == "feature_record":
        return {"kind": "feature_record", "feature_names": list(feature_names)}
    raise ExportError("input_kind must be 'url_features' or 'feature_record'")


def _feature_row(input_kind, feature_names, inp):
    if input_kind == "url_features":
        from preclick_url_features import extract
        f = extract(inp)
        return [float(f[n]) for n in feature_names], {"url": inp}
    vals = {n: float(inp[n]) for n in feature_names}
    return [vals[n] for n in feature_names], {"features": vals}


def _scaler_config(scaler):
    if scaler is None:
        return {"type": "none"}
    from sklearn.preprocessing import StandardScaler
    if not isinstance(scaler, StandardScaler):
        raise ExportError("Only StandardScaler is supported for linear exports; use export_sklearn_features_onnx for other pipelines.")
    mean = scaler.mean_.tolist() if scaler.with_mean else [0.0] * scaler.n_features_in_
    scale = scaler.scale_.tolist() if scaler.with_std else [1.0] * scaler.n_features_in_
    return {"type": "standard", "mean": mean, "scale": scale}
