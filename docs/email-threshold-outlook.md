# Email model thresholds: check on a real Outlook inbox (2026-12-06)

Arham's packages have no threshold (none was chosen in the notebook). To get warning decisions for the
demo, both email models were run through the extension on a real CSULB student inbox in Outlook Web.

**Data:** 4 real phishing emails the inbox owner had collected (pinned), 65 ordinary emails from the
same inbox (Canvas notifications, course mail, career services, newsletters, mail from classmates), and
the self-sent Pre-Click test emails. Messages were only opened in the reading pane; no link was clicked.
Every score shown by the extension matched a re-computation in Node on the same text with the
CSULB "CAUTION" banner removed, so the banner removal works in live Outlook.

**Effect of the banner** (same mails, banner kept vs. removed). The CNN reacts much more strongly than
logreg:

| Mail | logreg kept → removed | CNN kept → removed |
|---|---|---|
| Test mail "Room change" | 0.085 → 0.010 | 0.892 → 0.134 |
| Test mail "Renew your session" | 0.381 → 0.302 | 0.864 → 0.184 |
| Classmate: project topic | 0.312 → 0.235 | 0.943 → 0.511 |
| Real phishing "WPORK FROM HOME" | 0.162 → 0.106 | 0.707 → 0.426 |

## Results per threshold

| Threshold | logreg: real phishing caught | logreg: ordinary mail flagged | CNN: real phishing caught | CNN: ordinary mail flagged |
|---|---|---|---|---|
| 0.30 | 2/4 | 9/65 (14 %) | 4/4 | 34/65 (52 %) |
| **0.35** | **2/4** | **8/65 (12 %)** | 4/4 | 33/65 (51 %) |
| 0.50 | 1/4 | 7/65 (11 %) | 3/4 | 30/65 (46 %) |
| 0.70 | 1/4 | 5/65 (8 %) | 3/4 | 25/65 (38 %) |
| 0.90 | 1/4 | 2/65 (3 %) | 1/4 | 19/65 (29 %) |

Real phishing scores: logreg 0.368, 0.264, 0.106, 0.975; CNN 0.709, 0.804, 0.426, 1.000.

## Decision

- **logreg: 0.35**, set in the side panel's Settings. It is shown as "set in Settings, not by the model
  owner". It catches the two clearest phishing emails. The ordinary emails it flags sound like phishing
  themselves (an SSN correction request, a "Microsoft email service degradation" notice, job digests).
- **CNN: no threshold.** Its scores are shown but it makes no warning decision. On this inbox it scores
  ordinary Canvas notifications ("Assignment Graded…") at 0.97–1.00, so any threshold that catches
  phishing would also warn on about half of normal mail.

## Limits

- **Not a statistical evaluation:** 4 phishing emails and one inbox are far too few. 0.35 sits just
  below one phishing score (0.368).
- **Domain shift:** both models were trained on older public corpora (Enron, CEAS, SpamAssassin, …), and
  university mail looks different.
- **Not calibrated:** scores are not calibrated probabilities.
- **Persistence:** the threshold lives in the browser profile's extension settings. On another
  Chrome, set it again under Settings → team models.
