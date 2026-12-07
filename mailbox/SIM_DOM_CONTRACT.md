# Campus Mail ↔ extension DOM contract

The localhost adapter (`extension/content/adapter-localsim.js`) reads the simulation the same
way the Outlook adapter reads Outlook: from the rendered page. The simulation exposes no scores.

| Where | Attribute | Meaning |
|---|---|---|
| `<html>` | `data-sim-app="campus-mail"` | This is the simulation |
| `<html>` | `data-sim-view` | `inbox` (no message open), `message`, `manage`, `replay` (last two: not analyzed) |
| `<article>` | `data-sim-message`, `data-sim-message-id` | The open message |
| `<article>` | `data-sim-open-nonce` | Increases every time a message is opened or the scenario restarted; forces re-analysis |
| `<article>` | `data-sim-demo-case` | Optional Demo Model case ID |
| `<article>` | `data-sim-input-unavailable="body"` | Simulated protected message |
| inside | `data-sim-field="subject" / "sender-name" / "sender-address" / "body"` | Visible fields |
| body links | `<a href=… data-sim-link-id="l1">` | Destinations read from `href`, never opened |
| inside | `<script type="application/json" data-sim-link-extras>` | Per link: `preview_path` (static local page) and optional `preloaded_features` (illustrative record) |
