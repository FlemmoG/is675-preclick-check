# Model package contract — `preclick.model-package/1`

A model package is what the extension needs to score a **new** message: the model itself plus
everything required to turn a subject/body or a link into exactly the input the model saw in
the notebook. A CSV of test predictions is not a model package; it can only be replayed.

A package is one folder with `package.json` (and `model.onnx` for ONNX models), listed in
`extension/models/index.json`. The exporters in `models/export/preclick_export.py` write it.

## What the extension does with a package

1. **Validates** every field below. Invalid → "invalid", never used.
2. **Resolves class order.** If the owner has not confirmed class order and score direction, or
   the classes are not one `legitimate` + one `suspicious` → "unresolved", never used.
3. **Runs every parity example** through the extension's own preprocessing and runtime and
   compares with the score Python produced. Any difference > tolerance → "parity failed", never
   used. No parity examples → "unresolved".
4. Only then is the model **ready** and shown as *Live model* in the side panel.

`npm run models:verify` runs steps 1–3 in Node with the same code, before you reload Chrome.

## Fields

| Field | Meaning |
|---|---|
| `contract_version` | `"preclick.model-package/1"` |
| `package_id` | Unique ID, e.g. `email-tfidf-logreg-v1` |
| `model.name`, `model.family`, `model.algorithm`, `model.owner`, `model.version` | Identity. `family` is `classical_ml` or `pytorch`. |
| `task` | `email` or `website` |
| `dataset.dataset_id`, `dataset.split_id` | Dataset/version and held-out split the model was evaluated on |
| `feature_set` | `email_text`, `url_only` or `url_and_website` |
| `input` | Email: `{"fields":["subject","body"],"template":"{subject} {body}"}`: exactly how the notebook joined the fields. Optional `"field_cleaner":"<id>"` (a named cleaning function applied to subject and body separately, before joining; see below) and `"strip_joined":true` (Python `.strip()` on the joined text). Website: `{"kind":"url_string"}`, `{"kind":"url_features","extractor":"preclick-url-v1","feature_names":[…]}` or `{"kind":"feature_record","feature_names":[…]}` |
| `preprocessing` | Declarative; see below. No Python callables. |
| `runtime` | `{"type":"linear","coefficients":[…],"intercept":x}` or `{"type":"onnx","artifact":{"path":"model.onnx","sha256":"…"},"inputs":[{"name","role","dtype"}],"output":{"name"}}` |
| `output.raw_classes` | The model's classes **in the model's own order** (e.g. `clf.classes_`) |
| `output.raw_class_meaning` | Same order, each `legitimate` or `suspicious`. PhiUSIIL's original encoding is `["suspicious","legitimate"]` for classes `[0,1]`. |
| `output.score_source` | `sigmoid_of_decision` (binary linear), `probabilities` (vector over raw classes), `softmax_of_logits`, `sigmoid_of_logit` (refers to `raw_classes[1]`) |
| `output.higher_is_suspicious` | Must be `true`. The extension orients the score to the suspicious class using `raw_class_meaning`. |
| `output.calibrated`, `output.calibration_confirmed_by` | A score is shown as a calibrated probability only if both are set |
| `threshold` | `null`, or `{"value":0–1,"provided_by":"Name","same_direction_and_scale_confirmed":true}`. Without all three, no warning decision is made: the score is shown alone. Optional `"rule"`: `"at_or_above"` (default, score ≥ value warns) or `"greater_than"` (a tie counts as legitimate). |
| `explanation.method` | `linear_contributions` (exact coefficient × feature value, linear runtimes only) or `none` |
| `verification.class_order_confirmed_by` | Name of the owner who confirmed class order and score direction |
| `verification.parity_examples` | `[{"input":{…},"expected_score":p}]` computed by the original Python model; optional `"expected_label"` (0/1) must also match under the package threshold. Email input: `{"subject","body_text"}`; URL: `{"url"}`; record: `{"features":{…}}` |
| `verification.parity_tolerance` | Default `1e-4` |

### Supported preprocessing

- `sklearn_text_vectorizer`: `CountVectorizer`/`TfidfVectorizer` with `analyzer` `word`/`char`/`char_wb`,
  default token patterns (`(?u)\b\w\w+\b`, `(?u)\b\w+\b`), `lowercase`, `ngram_range`,
  `strip_accents` (`None`/`ascii`/`unicode`), `stop_words` list, `binary`, `idf`, `sublinear_tf`, `norm`.
- `word_vocab_tokenizer` (PyTorch): lowercase + word regex → vocab IDs, `unk_id`, `pad_id`,
  `max_length`, padding/truncation at start or end; optional attention mask and length inputs.
- `char_vocab_tokenizer` (PyTorch, `input.kind` `url_string`): `url_normalizer` `http-hostname/1` turns the link into
  Saurav's `normalize_host` (Python `urlsplit` hostname, http/https only, lowercased, trailing dots and one leading
  `www.` removed), then one id per character of the first `max_length` characters, `unk_id` for unknown
  characters, right padding with `pad_id` (Saurav's `encode_hosts`; an empty host stays all padding, as his code
  actually does).
- `url_features`: computed from the link's URL string (no fetching), optional `StandardScaler`. Extractors:
  `preclick-url-v1` (address features) and `host-features/1` (Saurav's 10 `host_features` on the normalized
  host). Optional `log1p_columns` and `cast_float32` reproduce a notebook that cast to float32 and applied
  `np.log1p` before scaling (scaler `mean`/`scale` stored as float32, as sklearn casts them).
- `output.score_dtype: "float32"` rounds the final score to float32 like torch/xgboost, so a threshold taken from
  the notebook's scores keeps its exact ties. Golden test for both host extractors: `url-host.test.mjs`.
- `feature_record`: numeric features read from a stored record (e.g. PhiUSIIL columns). Such a model
  **cannot run in real Outlook**; in the simulation it runs only on a preloaded record, labeled as such.
- `raw_text` for ONNX graphs that contain their own preprocessing.

### Named field cleaners

A notebook's own cleaning function can run in the extension only as a **named cleaner**: a verbatim
Python copy in `models/export/text_cleaners.py` plus a JavaScript twin in
`extension/core/preprocess/text-cleaners.js`, checked against each other by a golden file
(`tests/fixtures/build_cleaner_golden.py`, unit test `text-cleaners.test.mjs`).

| id | Source | Steps |
|---|---|---|
| `is675-email-clean/1` | Arham's `clean_text` (IS675_Email_Prep_and_Classic_ML.ipynb) | `html.unescape`, HTML tags removed, links → `urltoken`, addresses → `emailtoken`, money → `moneytoken`, lowercase, contractions joined, digits → `numtoken`, non-letters removed, spaces collapsed |

The JS twin reproduces Python's `re` semantics exactly (Unicode `\w`, `\d`, `\s`, `\b`; `re.I` matching
of İ/ı in `[a-z]`) and Python's `html.unescape` tables (generated by `tools/gen-html-entities.py`).
Verified on 190,000 randomized strings and Arham's 20 held-out emails with 0 differences. Python and
the browser can differ only for characters added in very recent Unicode versions, which the cleaner
removes anyway.

### What needs an extra adapter (not supported as delivered)

- Other custom Python cleaning functions (lemmatizers, spaCy): add a named cleaner as above, or apply the same rule before fitting.
- Hugging Face / WordPiece / BPE tokenizers (e.g. DistilBERT): needs a JavaScript tokenizer port and a parity check; also check model size (≥ 250 MB is impractical in an extension).
- `LinearSVC` and other models without 0–1 scores: export a probability model, or calibrate.
- Website models needing page content (`url_and_website`): unavailable before a click by design.
- Features from external lists (`URLSimilarityIndex`, `TLDLegitimateProb`, `URLCharProb`): unavailable before a click.

## Status of real team models

**Installed (2026-12-06):** Arham's email models, built from his export with
`python models/export/build_arham_email_packages.py <…/IS675_email_models_export/export>`:

| Package | Model | Parity in the extension |
|---|---|---|
| `arham-email-logreg-v1` | Logistic Regression on TF-IDF (best classical model) | 33/33, max deviation 5e-8 |
| `arham-email-cnn1d-v1` | PyTorch CNN 1D → ONNX (best PyTorch model) | 33/33, max deviation 2e-7 |

The build script re-scores Arham's 20 held-out examples and stops unless his cleaned texts, token ids
and scores are reproduced. Neither package has a threshold, because none was chosen in the notebook.
His Naive Bayes, Decision Tree, Random Forest, Gradient Boosting, Embedding MLP and BiLSTM were not
packaged (the tree models need TruncatedSVD + 11 hand-made features; possible, but not needed for the demo).

**Installed (2026-12-08):** Saurav's host-only URL models (his rerun, `PhiUSIIL_Host_Only_Extension_Check.ipynb`),
built with `python models/export/build_saurav_host_packages.py <…/phiusiil_host_only_run> --phiusiil <PhiUSIIL csv>`.
He retrained all four on the host name only (lowercased, trailing dots and one leading `www.` removed), because
PhiUSIIL's legitimate URLs never have a path and full-URL models flagged almost every real link. Thresholds are his,
chosen on validation for at most 1% false alarms, rule `greater_than` (a tie counts as legitimate).

| Package | Model | Threshold | Test AP | Recall | False alarms | Missed |
|---|---|---|---|---|---|---|
| `saurav-host-cnn-v1` | Character CNN (PyTorch), **his recommended model** | 0.79120934009552 | 0.9234 | 68.0% | 254 | 6,431 |
| `saurav-host-lstm-v1` | Character LSTM (PyTorch) | 0.6033065915107727 | 0.9159 | 66.6% | 252 | 6,707 |
| `saurav-host-xgb-v1` | XGBoost on 10 host features | 0.8389501571655273 | 0.8544 | 54.9% | 267 | 9,073 |
| `saurav-host-mlp-v1` | MLP on 10 host features (PyTorch) | 0.8448584675788879 | 0.8529 | 53.5% | 240 | 9,354 |

Test split: 47,074 URLs from domains not seen in training. The build script loads everything safely, stops unless
each model reproduces his `extension_check_20.json` (host, score, label), rebuilds his split (hashes match his
metadata) and reproduces every number in the table. In the extension each package passes 44 parity examples: his 20
(with his labels) plus the demo-mailbox links and edge cases.

Exact ties matter here: XGBoost and the MLP give identical scores to hosts with identical features, and his
thresholds are such scores (141 XGBoost and 13 MLP test URLs score exactly the threshold and count as legitimate).
The packages therefore reproduce float32 arithmetic (`cast_float32`, float32 scaler values, `score_dtype`).

Known gaps: bracketed IPv6 hosts are not scored (PhiUSIIL has none); a link without an http(s) host gets no URL
score. Internationalized hosts are read as written, as Python does (the browser would show `xn--…`).

Not packaged: his URL + website models from the first run; they need page content that exists only after a visit.

Before that, integration had only been exercised with the
**self-test fixtures** in `tests/fixtures/models/` (synthetic data, not phishing models): one for each
runtime path (linear TF-IDF, linear URL features with PhiUSIIL's flipped encoding, scikit-learn
RandomForest → ONNX, PyTorch → ONNX, URL+website feature record). All five pass parity in Node
and run inside the extension (end-to-end test).
