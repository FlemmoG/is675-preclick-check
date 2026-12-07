# Integration test cases (Demo Model)

These check message detection, states, labels, thresholds and warnings. They are **not model
performance results**. All Demo Model values are hand-picked and shown as *Illustrative*.

Provider: **Demo Model** (side panel → Settings). Step-by-step reveal **off**.
Localhost: open the message in Campus Mail. Outlook Web: email yourself a message whose subject
contains the token, with the same link (see `docs/outlook-verification.md`).

| # | Case | Localhost message | Outlook token | Expected side panel | Expected in page |
|---|---|---|---|---|---|
| 1 | Email below, URL above threshold | Inbox → "Action needed: renew your NB-SSO session…" | `[demo:main-suspicious]` + link `https://northbridge-sso-renewal.example/session/verify?ref=it-desk` | Email 0.31 < illus. threshold 0.50 "would not warn"; destination 0.87 ≥ 0.60 "meets threshold → warning"; comparison: "The checks disagree"; static preview (localhost only) | Red "Destination warning · Illustrative" badge beside the link |
| 2 | Legitimate, both below | Inbox → "Winter break hours…" | `[demo:legit-both-below]` + `https://library.northbridge.example/hours/winter-break` | 0.12 and 0.08, both "below threshold"; "Neither check meets its threshold" | No badge |
| 3 | No link | Inbox → "IS 675: room change for Thursday" | `[demo:no-link]` | Email 0.22; destination "No destination to analyze"; no comparison | No badge |
| 4 | Missing email model | Test cases → "Test case: email model missing" | `[demo:missing-email-model]` + `https://parcel-redelivery-desk.example/reschedule?id=48213` | Email "Check unavailable … simulates an installation with no email model"; destination 0.74 warning | Badge |
| 5 | Missing URL model | Test cases → "Test case: URL model missing" | `[demo:missing-url-model]` + any link | Email 0.41; destination "Check unavailable … no URL model" | No badge |
| 6 | Score without threshold | Test cases → "Test case: scores without a threshold" | `[demo:no-threshold]` + `https://survey-rewards-hub.example/claim` | 0.58 / 0.66, "No threshold configured: score only, no warning decision"; no comparison | No badge |
| 7a | Unavailable message input | Test cases → "Test case: protected message…" | Open an encrypted/protected message | "Email check unavailable … body could not be read"; destination "links are unknown" | No badge |
| 7b | Unsupported page | Campus Mail → Manage messages or Imported model predictions | Outlook Calendar | "Nothing to analyze on this view" | — |
| 7c | No message selected | Campus Mail inbox, nothing open | Outlook inbox, nothing open | "No message open" | — |
| 7d | Not a supported site | any other tab | — | "This page is not supported" | — |

Also covered: a message outside the catalog shows "The Demo Model only has predefined outputs…"
(no value is invented); the On/Off switch shows "Analysis is off" and removes badges; Team-models mode
never shows Demo values; the fallback mode labels them "Demo fallback" with the reason.

Automated: `npm test` (engine, 7 cases plus provider rules) and `npm run test:e2e` (all of the above in
Chromium with the real extension, localhost only).
