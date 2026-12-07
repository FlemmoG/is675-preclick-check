# PhiUSIIL: can URL features be recomputed before a click?

**For:** Saurav (website experiments), Khader (interpretation). **Measured:** 2026-12-04 on the public UCI
file `PhiUSIIL_Phishing_URL_Dataset.csv` (235,795 rows) with `models/export/phiusiil_feature_report.py`.

## Label encoding

The UCI file uses **1 = legitimate (134,850 rows), 0 = phishing (100,945 rows)**. Exports for our
project must flip both true and predicted labels so that 1 = suspicious, unless the notebook already did.

## Stored columns vs. values recomputed from the URL string

Agreement between the dataset's stored column and the same feature recomputed from the `URL`
column by `preclick-url-v1` (the extractor the extension uses):

| Feature | Phishing rows | Legitimate rows |
|---|---:|---:|
| DomainLength, IsDomainIP, TLDLength, NoOfSubDomain, NoOfQMarkInURL | 100% | 100% |
| HasObfuscation, NoOfObfuscatedChar, ObfuscationRatio | ≈99% | 100% |
| NoOfDegitsInURL, NoOfEqualsInURL, NoOfAmpersandInURL, IsHTTPS | 97–100% | 100% |
| DegitRatioInURL | 86.5% | 97.8% |
| **URLLength** | 48.2% | **0.0%** |
| **NoOfLettersInURL** / LetterRatioInURL | 50.8% / 36.9% | **0.0%** |
| **NoOfOtherSpecialCharsInURL** / SpacialCharRatioInURL | 43.2% / 35.5% | **0.0%** |

For every legitimate row, the stored `URLLength` is `len(URL) − 1`; for phishing rows it is
`len(URL)` about half the time. Letter and special-character counts show the same split.
**URLSimilarityIndex = 100 for 100% of legitimate rows** and 0.8% of phishing rows; it depends on
the authors' top-site list, which the extension does not have.

## What this means

1. A model trained on the stored columns cannot be given the same inputs for a real link, so
   the extension will (correctly) refuse it via the parity check. In real Outlook it is shown as
   unavailable, not silently fed different numbers.
2. Some stored URL columns differ systematically by class. That is consistent with a dataset
   artifact a model could learn instead of a real URL property. Worth checking before reporting
   URL-only results as meaningful: e.g. retrain without `URLSimilarityIndex` and with recomputed
   length/letter/special-character features, and compare.
3. For a URL-only model that **can** run before a click: compute features with
   `models/export/preclick_url_features.py` (identical to the extension) on the `URL` column,
   train on those, export with `export_sklearn_features_linear(..., input_kind="url_features")` or
   `export_sklearn_features_onnx(...)`. A character n-gram TF-IDF model on the raw URL string also
   works (`sklearn_text_vectorizer` with `analyzer="char_wb"`).

These are observations about data reproducibility, not model results.
