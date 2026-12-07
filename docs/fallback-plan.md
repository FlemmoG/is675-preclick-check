# Fallback plan for presentation day

| If this is missing… | Do this | What the audience sees |
|---|---|---|
| **Outlook Web fails on the day** (no login, Outlook changed its page) | Present only on the localhost simulation (the main demo never needed Outlook). Say: "The same extension also runs in Outlook Web; we verified that with a real university account." | Campus Mail + the real installed extension |
| **Team model packages** | Keep the provider on **Demo Model**. Every value is stamped *Illustrative*. | Scripted scenario, clearly labeled |
| **Prediction CSVs** | Skip the replay, or load **Sample data** and say it is synthetic (it is stamped *Sample data* everywhere). Use the team's results slides instead. | No team numbers invented |
| **Only aggregate metrics** | Import them under **Reported metrics**; show that table. | Reported figures, labeled as reported |
| **The extension misbehaves** | Reload it at `chrome://extensions`, reload the Campus Mail tab, press Restart scenario. If still broken, use the screenshots in `docs/screenshots/` (take them during rehearsal: `SHOTS=docs/screenshots npm run test:e2e`). | Screenshots |
| **Laptop has no internet** | Nothing changes: the mailbox, extension, fonts and replay all work offline. | — |
| **Port 4675 is busy** | Stop the other process. The extension only has permission for port 4675; do not change the port. | — |

**Rehearsal checklist (the day before):** `npm start` → `npm test` → load the extension → Settings: Demo Model,
Step-by-step reveal on, Large text on → run the main demo twice with Restart in between → import team CSVs,
review rejected rows, pin the cases you will show → quit and restart `npm start` to confirm imports and pins are still there.
