# Message to Arham and Saurav

> Hi Arham and Saurav,
>
> For the demo I need your held-out test predictions in one CSV format. The template is
> `templates/predictions_template.csv` in the repo, with one row per model prediction per test sample.
>
> **Required columns:** `task` (`email` or `website`), `dataset_id`, `split_id`, `sample_id`,
> `model_name`, `true_label`.
> **At least one of:** `predicted_label` (0/1) or `positive_score` (0–1).
> **Optional:** `model_family` (`classical_ml`/`pytorch`), `feature_set` (`email_text`, `url_only`,
> `url_and_website`), `threshold`, `case_title`, `case_summary` (short, classroom-safe).
>
> Labels must be normalized: **0 = legitimate, 1 = suspicious**. Saurav: the UCI PhiUSIIL file uses
> 1 = legitimate, so please flip both true and predicted labels, unless your notebook already remapped them.
> `positive_score` must be the probability or score for class 1 (suspicious). If your column is
> P(legitimate), export 1 − p.
>
> Please reply with:
> 1. The label encoding your notebook uses.
> 2. Which class/probability column you exported, and that higher = more suspicious.
> 3. Whether you chose an explicit threshold (and its value). If not, leave `threshold` blank. I won't assume 0.5.
> 4. The dataset version and the exact held-out split.
> 5. Whether sample IDs are the same across all your models. Please carry IDs from the shared
>    held-out sample list. Row numbers after shuffling or filtering are not reliable.
> 6. Saurav: the feature set for each model, `url_only` or `url_and_website`.
>
> A shortlist of interesting cases is enough for the presentation. To compare classical vs PyTorch
> side by side, I need both models' rows for the same sample IDs.
>
> Separately: the CSV only replays test cases. For the extension to score a *new* email, I'd need the
> trained model plus its preprocessing as a "model package". There is an exporter in
> `models/export/preclick_export.py`; see `models/MODEL_PACKAGE_CONTRACT.md`. Saurav, see
> `docs/phiusiil-url-feature-findings.md` first: several stored URL columns can't be recomputed from a
> real URL, and `URLSimilarityIndex` is 100 for every legitimate row.
>
> Thanks!
