# Pre-Click Check: IS 675 phishing detection demo

A Chrome extension that analyzes the **currently open email** and its **link destinations**, without opening any link, plus a
localhost Outlook-style mailbox (**Campus Mail**) it can analyze, and a replay view for the team's held-out predictions.

```
extension/        Chrome extension (Manifest V3, no build step)
  core/           shared engine, providers, model-package loader, preprocessing, runtimes
  content/        page adapters (Outlook Web, localhost simulation), in-page warning
  offscreen/      analysis host (runs the engine and ONNX Runtime Web)
  sidepanel/      the single result interface for both page types
  models/         installed team model packages (Arham's email LR + CNN, Saurav's host-only CNN, LSTM, XGBoost, MLP) + index.json
mailbox/          Campus Mail: localhost simulation + "Imported model predictions" (Node, no dependencies)
models/           model package contract + Python exporters for the team
templates/        CSV template, Sample data, metrics template
docs/             presenter script, fallback plan, handoff message, test cases, Outlook verification, email-threshold check, PhiUSIIL findings
tests/            unit tests, end-to-end test, self-test fixtures
```

## What is verified, and what is not

| Part | Status |
|---|---|
| Extension on the localhost simulation | **Verified** in Chromium with the real unpacked extension (`npm run test:e2e`, 23 checks) |
| Extension on real Outlook Web | **Verified** 2026-12-06 with a real university account (`outlook.cloud.microsoft`, German UI), Demo Model, all test cases. Not covered: a message opened “in a new window”. Record: `docs/outlook-verification.md`. |
| Live inference with the **team's** models | **Email: integrated** 2026-12-06: Arham's Logistic Regression and PyTorch CNN 1D run in the extension and reproduce his Python scores (33/33 parity examples each, incl. his 20 held-out emails); e2e-tested in Chromium. No threshold chosen yet, so they show scores without a warning decision. **Website: integrated** 2026-12-08: Saurav's four host-only models (character CNN, character LSTM, XGBoost and MLP on 10 host features), retrained by him on the link's host name only, with his thresholds (chosen on validation for ≤ 1% false alarms). His split, test metrics and 20-URL extension checks are reproduced; all four pass parity in the extension, including his own decisions on threshold ties. Details: `models/MODEL_PACKAGE_CONTRACT.md`. |
| Inference runtimes and preprocessing | Exercised end to end with **self-test fixtures** (synthetic, not phishing models): TF-IDF linear, URL features (flipped PhiUSIIL encoding), scikit-learn → ONNX, PyTorch → ONNX, URL+website record. All reproduce Python scores within 1e-4. |
| Demo Model scores | Hand-picked illustrative values. Not predictions, not team results. |

## 1. Run the localhost mailbox

Requires Node 20+ (tested with Node 24). No install is needed to run the mailbox: it has no dependencies and works offline.

```bash
npm start            # Campus Mail at http://localhost:4675
```

Messages, imports and pins are saved in `mailbox/data/` and survive restarts. Delete that folder to start fresh.
The extension only has permission for port **4675**; keep it.

## 2. Load the extension into Chrome

1. Open `chrome://extensions`, turn on **Developer mode**.
2. **Load unpacked** → select the `extension/` folder.
3. Pin **Pre-Click Check** and click its icon to open the side panel.
4. Reload any Campus Mail / Outlook tab that was already open.

Permissions: `sidePanel`, `storage`, `offscreen`, and host access only to Outlook Web
(`outlook.office.com`, `outlook.office365.com`, `outlook.cloud.microsoft`) and `localhost:4675`.
Message text and link destinations stay in memory for the open message only; nothing is stored or sent
anywhere; links are never opened or fetched.

### Phishermen animation

When a check warns, the team's phishermen (cut-outs in `extension/assets/phishermen/`, made with
`tools/phishermen/`) take over the mailbox tab for about five seconds: they surface from the water, a
"PHISHING! DETECTED" stamp slams down, fish burst out, a net drops and reels them out. Click or Esc skips it.
It plays once per message (at the warning step in step-by-step reveal), still shows which check warned and
whether values are illustrative, and can be replayed from the side panel ("Replay phishermen") or turned off
in Settings → Presentation. With reduced motion turned on in the OS it only fades in and out.
The original photos the cut-outs were made from are not part of the repository.

## 3. Test the localhost integration

Open `http://localhost:4675`, open a message, watch the side panel. Expected results for every case are in
`docs/test-cases.md`. Automated:

```bash
npm install          # once: Playwright + ONNX Runtime Web (dev only)
npm test             # 66 unit tests
npm run test:e2e     # real extension in Chromium against the simulation (port 4675 must be free)
```

Provider (side panel → Settings):
- **Demo Model (illustrative)**: predefined values for demo scenarios and test cases only.
- **Team models only**: installed, parity-verified packages; missing models are shown as unavailable.
- **Team models, with Demo fallback**: explicit opt-in; fallback values are labeled "Demo fallback".

## 4. Test the Outlook Web integration

Verified once (see `docs/outlook-verification.md`). To re-check after an Outlook update, send yourself the
test emails listed there, compare with the expected states, and if anything differs, copy the content-free
**Outlook page diagnostics** report from Settings.

CSULB's mail system inserts a "CAUTION: This email was sent from a CSULB student account…" banner into
every mail from a student account. The Outlook adapter removes it, and the links inside it, before any model
sees the text; the side panel notes when it did. The banner's wording ("job offers", "account problems",
"suspicious emails") otherwise raised harmless short mails from 0.15 to 0.47 (logreg) and from 0.26 to
0.67 (CNN). The same applies to the "CAUTION: This email was sent from an external source." line and to
Outlook's first-contact safety tip ("You don't often get email from …", German or English). Of the tip, only
its own `https://aka.ms/LearnAboutSenderIdentification` link is dropped, so a sender who copies the tip's
wording cannot hide another link behind it. Other banners can be added to `PHD.MAIL_SYSTEM_BANNERS` in
`extension/content/common.js`.

## 5. Install a team model

1. The model owner exports with `models/export/preclick_export.py` (contract: `models/MODEL_PACKAGE_CONTRACT.md`).
   Example: `export_sklearn_text_linear(vectorizer, clf, out_dir="extension/models/email-tfidf", …)`.
2. Add `"email-tfidf/package.json"` to `extension/models/index.json`.
3. `npm run models:verify`: runs the extension's own loader and parity check in Node.
4. Reload the extension; Settings lists the package as **Ready** or explains why not.

Arham's email packages carry no threshold. On a real inbox, logreg at **0.35** (set in Settings) worked best,
and the CNN gets none: `docs/email-threshold-outlook.md`.

URL models that should run before a click must use the shared URL extractor
(`models/export/preclick_url_features.py`). Read `docs/phiusiil-url-feature-findings.md` first.
Models needing page features are shown as unavailable in Outlook by design.

Saurav's host-only URL models read the link's host name through `extension/core/preprocess/url-host.js`
(a twin of his `normalize_host` and `host_features`). Rebuild them with
`python models/export/build_saurav_host_packages.py <…/phiusiil_host_only_run> --phiusiil <PhiUSIIL csv> --dump-split split.json`,
then `node tools/check-host-models.mjs split.json` rescores his whole test split with the extension's code.

## 6. Import team predictions (replay)

Campus Mail → **Imported model predictions** → **Choose CSV files** (format: `templates/predictions_template.csv`).
Every file shows an import report (accepted, rejected rows with reasons and fixes, warnings, label conflicts)
**before** anything is added. Failed imports leave loaded data untouched. Then: Case browser → choose Email or
Website, split, case; filter disagreements / false positives / false negatives; reveal the dataset label; pin cases.
**Load Sample data** loads a synthetic file that is marked "Sample data" everywhere. Aggregate figures go under
**Reported metrics** (`templates/metrics_template.csv`). The replay never computes accuracy and never matches email to
website records.

## 7. Prepare the presentation

- Main demo: **Main demo** button (or `http://localhost:4675/#/demo`). **Restart scenario** / `R` resets it.
- Side panel Settings: Demo Model, **Step-by-step reveal** on, **Large text** on. Drag the side panel wider.
- **Warning threshold for team models:** Settings → Installed team model packages → *Warning threshold*, per model
  (number or slider; empty = no threshold). It is never pre-filled, and the panel labels it "set in Settings, not by
  the model owner". Agree the value with the team (Khader/Arham) and say in the talk that it was chosen for the demo.
- Reveal: **Next** in the panel, `Alt+Shift+N` anywhere; reset `Alt+Shift+R`.
- Script: `docs/presenter-script.md`. Fallbacks: `docs/fallback-plan.md`.
- Handoff to Arham and Saurav: `docs/handoff-message.md`.

## Maintenance

- `node tools/vendor.mjs`: re-copy ONNX Runtime Web and fonts after upgrading dependencies.
- `node tools/render-previews.mjs`: re-render the PNG snapshots of `mailbox/public/previews/*.html`.
- `python tests/fixtures/build_fixtures.py`: rebuild the self-test fixtures (needs numpy, scikit-learn, skl2onnx, torch).

## License

MIT, see `LICENSE`. The email model packages in `extension/models/` were trained by a team member on
public email corpora (CEAS 2008, Enron, Ling-Spam, Nazario, Nigerian Fraud, SpamAssassin); their parity
examples contain short excerpts from those corpora.
