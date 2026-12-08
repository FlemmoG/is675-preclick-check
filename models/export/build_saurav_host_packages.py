"""Build extension model packages from Saurav's host-only run (phiusiil_host_only_run).

    python models/export/build_saurav_host_packages.py <.../phiusiil_host_only_run> \
        [--phiusiil <PhiUSIIL_Phishing_URL_Dataset.csv>] [--dump-split <file.json>] [--out extension/models]

Needs: numpy, pandas, torch, onnx, scikit-learn, xgboost, onnxmltools (+ tldextract for --phiusiil).

* Loads the four models safely: weights.pt with torch.load(weights_only=True), scaler.joblib through
  an allowlisted unpickler, model.json with xgboost. Model code is Saurav's (saurav_host_models.py,
  copied from PhiUSIIL_Host_Only_Extension_Check.ipynb). Nothing is retrained.
* Stops unless each model reproduces its extension_check_20.json: normalized host, score and label.
* With --phiusiil it rebuilds Saurav's split, compares it with the split hashes in metadata.json and
  recomputes his test metrics. --dump-split writes the test URLs and Python scores for
  tools/check-host-models.mjs, which scores them again with the extension's own code.
* Thresholds are Saurav's, at full precision, with his rule "phishing when score > threshold".
* Writes tests/fixtures/url-host-golden.json for tests/unit/url-host.test.mjs.
"""
import argparse
import hashlib
import io
import json
import os
import random
import re
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import saurav_host_models as S  # noqa: E402  (imports xgboost before torch)
from preclick_export import _base, safe_joblib_load, write_package  # noqa: E402

MODELS = {  # folder -> (package id, display name, family, algorithm)
    "cnn_host": ("saurav-host-cnn-v1", "Character CNN on the host name (PyTorch)", "pytorch", "CharacterCNN, 2 conv widths, 128 channels"),
    "lstm_host": ("saurav-host-lstm-v1", "Character LSTM on the host name (PyTorch)", "pytorch", "CharacterLSTM, hidden 64"),
    "xgb_host": ("saurav-host-xgb-v1", "XGBoost on 10 host features", "classical_ml", "XGBClassifier, 150 trees, depth 7"),
    "mlp_host": ("saurav-host-mlp-v1", "MLP on 10 host features (PyTorch)", "pytorch", "TabularMLP 64-32"),
}
DATASET_ID = "PhiUSIIL (UCI), duplicates removed, labels flipped (1 = phishing)"
SPLIT_ID = "test (StratifiedGroupKFold by registered domain, seed 675; 47,074 rows)"
NORMALIZATION = "HTTP(S) hostname, lowercase, trim trailing dots, remove one leading www."


def check_metadata(m):
    meta = m["meta"]
    assert meta["class_map"] == {"0": "legitimate", "1": "phishing"}, meta["class_map"]
    assert meta["decision_rule"] == "score > threshold" and meta["score"] == "phishing_probability"
    assert meta["input"] == "normalized_hostname" and meta["normalization"] == NORMALIZATION, meta["normalization"]
    if "vocabulary" in meta:
        assert (meta["pad_id"], meta["unknown_id"], meta["max_host_chars"]) == (S.PAD_ID, S.UNKNOWN_ID, S.MAX_HOST_CHARS)
        assert meta["truncation"] == "keep first max_host_chars" and meta["right_padding"] is True
    else:
        assert meta["feature_names"] == list(S.host_features("a.b")), meta["feature_names"]
    if "log1p_columns" in meta:
        assert meta["log1p_columns"] == S.LOG1P_COLUMNS


def check_extension_fixture(folder, m):
    """Saurav's check: normalized host first, then the score, then the predicted label."""
    ex = json.load(open(os.path.join(folder, "extension_check_20.json"), encoding="utf-8"))
    assert ex["model"] == m["name"] and ex["decision_rule"] == "score > threshold"
    rows = ex["examples"]
    hosts = [S.normalize_host(r["url"]) for r in rows]
    assert hosts == [r["normalized_host"] for r in rows], "normalize_host does not match his fixture"
    p = S.score_hosts(m, hosts)
    t = m["meta"]["threshold"]
    for r, s in zip(rows, p):
        assert r["threshold"] == t
        assert abs(float(s) - r["phishing_probability"]) < 1e-6, (r["url"], float(s), r["phishing_probability"])
        assert int(s > t) == r["predicted_label"], r["url"]
    print(f"{m['name']}: extension_check_20.json reproduced (20/20 hosts, scores within 1e-6, labels)")
    return rows


def phiusiil_checks(csv, models, dump_path):
    """Rebuild Saurav's split (cell 2), compare split hashes, recompute his test metrics."""
    import ipaddress
    from functools import lru_cache
    from urllib.parse import urlsplit
    import pandas as pd
    import tldextract
    from sklearn.metrics import average_precision_score, confusion_matrix
    from sklearn.model_selection import StratifiedGroupKFold

    data = pd.read_csv(csv, encoding="utf-8-sig", keep_default_na=False)
    data["URL"] = data["URL"].str.strip()
    data = data.drop_duplicates("URL", keep="first").reset_index(drop=True)
    hosts = data["URL"].map(S.normalize_host).to_numpy()
    labels = data["label"].eq(0).astype("int64").to_numpy()
    suffix = tldextract.TLDExtract(suffix_list_urls=(), include_psl_private_domains=True)

    @lru_cache(maxsize=None)
    def group_for_host(host):
        try:
            return ipaddress.ip_address(host).compressed
        except ValueError:
            return suffix(host).top_domain_under_public_suffix or host

    groups = data["URL"].map(lambda url: group_for_host(urlsplit(url).hostname.lower().rstrip("."))).to_numpy()
    dev, test = next(StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=675).split(labels, labels, groups))
    tr, va = next(StratifiedGroupKFold(n_splits=4, shuffle=True, random_state=676).split(labels[dev], labels[dev], groups[dev]))
    split = {"train": dev[tr], "validation": dev[va], "test": test}
    sha = {k: hashlib.sha256(np.asarray(v, dtype="<i8").tobytes()).hexdigest() for k, v in split.items()}
    out = {}
    dump = {"urls": data["URL"].to_numpy()[test].tolist(), "labels": labels[test].tolist(), "models": {}}
    for name, m in models.items():
        assert sha == m["meta"]["split_index_sha256"], f"{name}: split differs from Saurav's"
        p = S.score_hosts(m, hosts[test])
        t = m["meta"]["threshold"]
        tn, fp, fn, tp = confusion_matrix(labels[test], p > t, labels=[0, 1]).ravel()
        res = {"AP": float(average_precision_score(labels[test], p)), "FP": int(fp), "FN": int(fn),
               "recall": float(tp / (tp + fn)), "at_threshold": int(np.sum(p == np.float32(t)))}
        mt = m["meta"]["test"]
        assert abs(res["AP"] - mt["AP"]) < 1e-6 and (res["FP"], res["FN"]) == (mt["FP"], mt["FN"]), (name, res, mt)
        out[name] = res
        dump["models"][name] = {"threshold": t, "scores": [float(x) for x in p]}
        print(f"{name}: split hashes match; test AP {res['AP']:.6f}, FP {res['FP']}, FN {res['FN']} reproduced "
              f"({res['at_threshold']} test URLs score exactly the threshold)")
    all_hosts = {"urls": data["URL"].tolist(), "hosts": hosts.tolist()}
    if dump_path:
        json.dump({"test": dump, "all": all_hosts}, open(dump_path, "w", encoding="utf-8"))
        print("wrote", dump_path)
    return out


def seed_urls(repo):
    seeds = json.load(open(os.path.join(repo, "mailbox", "seed", "messages.json"), encoding="utf-8"))["messages"]
    return sorted({u for m in seeds for u in re.findall(r"\]\((https?://[^)\s]+)\)", m.get("body", ""))})


EDGE = [
    "https://www.csulb.edu", "https://www.csulb.edu/academic-affairs/academic-calendar",
    "https://login.microsoftonline.com/common/oauth2", "https://docs.google.com/document/d/x/edit",
    "HTTPS://WWW.Example.COM./Path", "http://192.168.10.5/paypal/login.php", "https://user@evil.example:8443/x",
    "https://bücher.example/", "https://xn--bcher-kva.example", "https://www./", "https://www.www.example.com",
    "  https://padded.example/q?x=1  ", "https://example.com#frag", "https://example.com?only=query",
    "https://paypal.com.secure-login.example.ru/a", "http://010.1.1.1/", "https://" + "a" * 300 + ".com",
    "https://sub" + ".sub" * 70 + ".example.com/",
]


def py_normalize(url):
    try:
        return S.normalize_host(url), None
    except ValueError as e:
        return None, str(e)


def onnx_torch(model, dummy, input_name, output_name="logit"):
    import torch
    buf = io.BytesIO()
    kw = dict(input_names=[input_name], output_names=[output_name], opset_version=17)
    try:
        torch.onnx.export(model, (dummy,), buf, dynamo=False, **kw)
    except TypeError:
        torch.onnx.export(model, (dummy,), buf, **kw)
    return buf.getvalue()


def onnx_xgb(model):
    from onnxmltools.convert import convert_xgboost
    from onnxmltools.convert.common.data_types import FloatTensorType
    booster = model.get_booster()
    names = booster.feature_names
    booster.feature_names = None  # the converter wants f0..f9; the order is checked in check_metadata
    try:
        return convert_xgboost(model, initial_types=[("features", FloatTensorType([None, 10]))], target_opset=15).SerializeToString()
    finally:
        booster.feature_names = names


def package(folder_name, m, check_rows, urls, metrics):
    import torch
    pkg_id, name, family, algorithm = MODELS[folder_name]
    meta = m["meta"]
    t = meta["threshold"]
    mt = meta["test"]
    measured = metrics.get(folder_name)
    notes = (
        f"Saurav's host-only run (PhiUSIIL_Host_Only_Extension_Check.ipynb). The model sees only the link's host name: "
        f"lowercased, trailing dots and one leading \"www.\" removed. Threshold {t} was chosen by Saurav on the validation "
        f"split for at most 1% false alarms; a link counts as phishing only when its score is above it. "
        f"His test split (47,074 URLs, domains unseen in training): AP {mt['AP']:.4f}, phishing recall "
        f"{mt['Phishing recall']:.1%}, false alarms {mt['FP']} ({mt['FPR']:.2%}), missed phishing {mt['FN']}. "
        + (f"The extension's build script rebuilt his split and reproduced these numbers. " if measured else "")
        + "PhiUSIIL's legitimate URLs are mostly bare popular domains, so hosts with subdomains or unusual "
          "names can score high. Scores are not calibrated probabilities."
    )
    pkg = _base(package_id=pkg_id, name=name, family=family, algorithm=algorithm, owner="Saurav", version=None,
                task="website", dataset_id=DATASET_ID, split_id=SPLIT_ID, feature_set="url_only",
                raw_classes=[0, 1], class_meaning={0: "legitimate", 1: "suspicious"},
                score_source="probabilities" if folder_name == "xgb_host" else "sigmoid_of_logit",
                calibrated=False, calibration_confirmed_by=None,
                threshold=t, threshold_provided_by="Saurav (metadata.json: chosen on validation for ≤ 1% false alarms; phishing when score > threshold)",
                class_order_confirmed_by="Saurav (metadata.json class_map: 0 = legitimate, 1 = phishing)",
                explanation="none", notes=notes)
    pkg["threshold"]["rule"] = "greater_than"
    # torch and xgboost return float32 scores, and Saurav's thresholds are float32 values: a score
    # rounded the same way keeps his ties (score == threshold -> legitimate).
    pkg["output"]["score_dtype"] = "float32"
    if "vocabulary" in meta:
        pkg["input"] = {"kind": "url_string"}
        pkg["preprocessing"] = {"type": "char_vocab_tokenizer", "url_normalizer": "http-hostname/1",
                                "vocab": meta["vocabulary"], "max_length": meta["max_host_chars"],
                                "pad_id": meta["pad_id"], "unk_id": meta["unknown_id"]}
        pkg["runtime"] = {"type": "onnx", "inputs": [{"name": "token_ids", "role": "token_ids", "dtype": "int64"}],
                          "output": {"name": "logit"}}
        dummy = torch.zeros((1, meta["max_host_chars"]), dtype=torch.long)
        dummy[0, :5] = torch.tensor([3, 4, 5, 6, 7])
        artifact = onnx_torch(m["model"], dummy, "token_ids")
    else:
        pkg["input"] = {"kind": "url_features", "extractor": "host-features/1", "feature_names": meta["feature_names"]}
        pre = {"type": "url_features"}
        if folder_name == "mlp_host":
            sc = m["scaler"]
            assert sc.with_mean and sc.with_std and list(sc.feature_names_in_) == meta["feature_names"]
            pre.update(cast_float32=True, log1p_columns=meta["log1p_columns"],
                       # sklearn's transform casts mean_ and scale_ to the data's dtype (float32) first
                       scaler={"type": "standard", "mean": sc.mean_.astype(np.float32).tolist(),
                               "scale": sc.scale_.astype(np.float32).tolist()})
            pkg["runtime"] = {"type": "onnx", "inputs": [{"name": "features", "role": "features", "dtype": "float32"}],
                              "output": {"name": "logit"}}
            artifact = onnx_torch(m["model"], torch.zeros((1, 10)), "features")
        else:
            pkg["runtime"] = {"type": "onnx", "inputs": [{"name": "features", "role": "features", "dtype": "float32"}],
                              "output": {"name": "probabilities"}}
            artifact = onnx_xgb(m["model"])
        pkg["preprocessing"] = pre

    # Parity: his 20 fixture URLs (with his labels) plus the demo mailbox links and edge cases.
    feature_model = "vocabulary" not in meta
    examples = [{"input": {"url": r["url"]}, "expected_score": r["phishing_probability"],
                 "expected_label": r["predicted_label"], "source": f"Saurav extension_check_20.json ({r['sample_type']})"}
                for r in check_rows]
    extra = []
    for u in urls:
        host, err = py_normalize(u)
        if err is None and not (feature_model and host == ""):
            extra.append((u, host))
    p = S.score_hosts(m, [h for _, h in extra])
    examples += [{"input": {"url": u}, "expected_score": float(s), "source": "Python twin (saurav_host_models.py)"}
                 for (u, _), s in zip(extra, p)]
    pkg["verification"]["parity_examples"] = examples
    write_package(pkg, os.path.join(OUT, pkg_id.replace("-v1", "")), artifact)


def golden(repo, urls, vocab):
    """Cases for tests/unit/url-host.test.mjs: host, error, features and token ids from Python."""
    rng = random.Random(675)
    pieces = ["http", "https", "HTTP", "hTtPs", "ftp", "://", ":", "//", "/", "///", "@", "user:pw@", ":8080",
              "www.", "WWW.", "www", ".", "..", "-", "?", "#", "[", "]", "[::1]", "%2e", "\\", " ", "\t", "\n",
              "\r", "\x00", "\x1f", "\x7f", " ", "　", "example", "PayPal", "login", "com", "co.uk",
              "192.168.0.1", "010.0.0.1", "256.1.1.1", "1.2.3", "0", "²", "①", "٣", "İ", "ı", "ß", "Σ", "ΑΣ", "ſ",
              "K", "ﬁ", "Ⅻ", "／", "﹫", "：", "？", "＃", "ｅｘａｍｐｌｅ", "ä", "bücher", "日本", "🙂", "xn--bcher-kva"]
    cases = list(urls)
    for _ in range(4000):
        cases.append("".join(rng.choice(pieces) for _ in range(rng.randint(0, 9))))
    for _ in range(2000):
        cases.append(rng.choice(["http://", "https://", "HTTPS://", " https://", "https:/", "http:"]) +
                     "".join(rng.choice(pieces) for _ in range(rng.randint(0, 8))))
    out = []
    for u in dict.fromkeys(cases):
        host, err = py_normalize(u)
        c = {"url": u, "host": host}
        if host is not None:
            ids = S.encode_hosts([host], vocab)[0]
            c["ids"] = ids[: int(np.count_nonzero(ids))].tolist()  # rest is padding
            c["features"] = S.host_features(host) if host else None
        out.append(c)
    path = os.path.join(repo, "tests", "fixtures", "url-host-golden.json")
    json.dump({"vocab_from": "saurav-host-cnn", "max_length": S.MAX_HOST_CHARS, "cases": out},
              open(path, "w", encoding="utf-8"), ensure_ascii=True)
    print("wrote", path, len(out), "cases")


def main():
    global OUT
    ap = argparse.ArgumentParser()
    ap.add_argument("run_dir")
    ap.add_argument("--phiusiil")
    ap.add_argument("--dump-split")
    ap.add_argument("--out", default=os.path.join(HERE, "..", "..", "extension", "models"))
    a = ap.parse_args()
    OUT = a.out
    repo = os.path.normpath(os.path.join(HERE, "..", ".."))

    # xgb first: see the import note in saurav_host_models.py
    order = ["xgb_host", "cnn_host", "lstm_host", "mlp_host"]
    models = {k: S.load(os.path.join(a.run_dir, k), safe_joblib_load) for k in order}
    for m in models.values():
        check_metadata(m)
    assert models["cnn_host"]["meta"]["vocabulary"] == models["lstm_host"]["meta"]["vocabulary"]
    checks = {k: check_extension_fixture(os.path.join(a.run_dir, k), m) for k, m in models.items()}
    metrics = phiusiil_checks(a.phiusiil, models, a.dump_split) if a.phiusiil else {}

    urls = list(dict.fromkeys(seed_urls(repo) + EDGE))
    for k in order:
        package(k, models[k], checks[k], urls, metrics)
    fixture_urls = [r["url"] for rows in checks.values() for r in rows]
    golden(repo, list(dict.fromkeys(fixture_urls + urls)), models["cnn_host"]["meta"]["vocabulary"])


OUT = None
if __name__ == "__main__":
    main()
