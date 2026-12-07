# Outlook Web adapter: verification record

**Status: verified on 2026-12-06** against live Outlook Web with a real university account.

| | |
|---|---|
| Host | `outlook.cloud.microsoft` (`outlook.office.com` redirects there) |
| Tenant / UI | CSULB student account, Outlook UI in **German** |
| Browser | Chromium (Playwright build) with the unpacked extension loaded from `extension/` |
| Provider | Demo Model (illustrative values), step-by-step reveal off |
| Team models | None needed: the test checks reading the page, not model quality |

## What was fixed during the run

The first pass found the body only through a fallback selector, the subject only by luck (first of six
generic headings) and no sender at all. The original candidates depended on English labels
(`aria-label="Message body"`) or on an address in a `title` attribute. They were replaced with
Outlook's generated ids, which are the same in every UI language:

| Field | Selector that matched | Note |
|---|---|---|
| Reading pane | `#ReadingPaneContainerId` | |
| Body | `div[id^="UniqueMessageBody"]` | aria-label is translated ("Nachrichtentext") |
| Subject | `[id^="CONV_"][id$="_SUBJECT"]` | |
| Sender | `[id^="MSG_"][id$="_FROM"]` | display name only; Outlook does not put the address in the page (only in the hover card), so the side panel shows the name |

### Mail-system banner (added after the run)

CSULB adds a "CAUTION: This email was sent from a CSULB student account. … for validation." banner to the
body of every mail from a student account. The sender did not write it and the training data never
contained it, but its words moved Arham's email models towards phishing (measured on short harmless mails:
logreg 0.15 → 0.47, CNN 0.26 → 0.67). The adapter now removes the banner from the body text, wherever it
sits, and drops links inside it (its `alert@csulb.edu` address). The side panel says when this happened.
Defined in `PHD.MAIL_SYSTEM_BANNERS` (`extension/content/common.js`), unit-tested in
`tests/unit/content-common.test.mjs`. Re-checked in live Outlook on 2026-12-06 with team models on 75 messages:
the side-panel note appears on every mail that carries the banner, and the extension's scores match a
re-computation with the banner removed (`docs/email-threshold-outlook.md`).

## Results

Test emails were sent to the account itself, each with a `[demo:…]` token in the subject and real
hyperlinks to `.example` domains (they never resolve).

| # | Case | Result |
|---|---|---|
| 1 | `[demo:main-suspicious]`: email 0.31 below, destination 0.87 above threshold | ✅ scores, "checks disagree", red badge beside the link (one per link; the test mail had the link twice) |
| 2 | `[demo:legit-both-below]` | ✅ 0.12 / 0.08, no badge |
| 3 | `[demo:no-link]` | ✅ 0.22, "No destination to analyze" |
| 4 | `[demo:missing-email-model]` | ✅ email check unavailable, destination 0.74 with badge |
| 6 | `[demo:no-threshold]` | ✅ 0.58 / 0.66, no decision, no badge |
| — | Message without a demo token | ✅ "no predefined output", no value invented |
| 7b | Calendar (direct URL and via the left app bar, no page reload) | ✅ "Nothing to analyze on this view"; back to Mail re-analyzes |
| 7c | Inbox with nothing selected | ✅ "No message open" |
| — | **Safe Links**: the university rewrites every link | ✅ decoded locally ("Decoded from the Microsoft Safe Links wrapper. Not opened.") |
| — | Conversation view (sent copy and received copy grouped) | ✅ the expanded message is analyzed |
| — | Rapid switching between messages (120–350 ms per click) | ✅ always the open message, stale badges removed |
| — | Phishermen animation over Outlook | ✅ plays; images load despite Outlook's content security policy |

**Not covered:** a message opened **in a new window** (double-click / "open in new window"). Outlook opens
a blank popup and fills it from the main window; Chrome does not run content scripts in that kind of
window, so nothing is analyzed there. Use the reading pane for the demo.

## Re-checking after an Outlook update

1. Send yourself the test emails above (subject token + hyperlink inserted with *Insert link*):
   - `[demo:main-suspicious] …` → `https://northbridge-sso-renewal.example/session/verify?ref=it-desk`
   - `[demo:legit-both-below] …` → `https://library.northbridge.example/hours/winter-break`
   - `[demo:no-link] …` (text only)
2. Load the extension, provider **Demo Model**, open each message, compare with the table above and
   `docs/test-cases.md`.
3. If something differs: Settings → **Outlook page diagnostics** → **Run diagnostics on this tab** →
   **Copy report**. It contains only selector match counts, attribute names and text lengths, no message
   text, subjects, names or addresses.

Never share passwords, one-time codes or session cookies. If your university uses another Outlook host,
it must be added to the manifest (currently `outlook.office.com`, `outlook.office365.com`,
`outlook.cloud.microsoft`).
