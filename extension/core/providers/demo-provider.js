// Demo Model provider: deterministic lookups in demo-catalog.js. Same outcome shape as the team
// provider, so the engine, thresholds, warnings and UI treat both identically, except every
// outcome carries source "demo_model" and is labeled Illustrative.

import { DEMO_CASES, demoCaseIdFor } from '../demo-catalog.js';

export const DEMO_MODEL = {
  package_id: 'demo-model',
  name: 'Demo Model',
  family: null,
  feature_set: 'illustrative',
  is_demo: true,
};

const NO_EXPLANATION = 'Demo Model values are predefined for this scenario. They are not model output, so there is no model explanation.';

function scored(entry, task) {
  return {
    status: 'scored',
    source: 'demo_model',
    model: { ...DEMO_MODEL, task },
    score: entry.score,
    threshold: entry.threshold == null ? null : { value: entry.threshold, origin: 'illustrative' },
    calibrated: false,
    attribution: null,
    explanation_note: NO_EXPLANATION,
    input_basis: task === 'email' ? 'demo_case_lookup' : 'demo_destination_lookup',
  };
}

function unavailable(code, text, task) {
  return { status: 'unavailable', source: 'demo_model', model: { ...DEMO_MODEL, task }, code, text };
}

export function createDemoProvider() {
  return {
    id: 'demo',
    async emailChecks(message) {
      const id = demoCaseIdFor(message);
      if (!id) {
        return [unavailable('demo_no_entry', 'The Demo Model only has predefined outputs for the demo scenarios and test cases. This message is not one of them, so no score is shown.', 'email')];
      }
      const c = DEMO_CASES[id];
      if (c.email?.simulate === 'model_missing') {
        return [unavailable('simulated_model_missing', 'Demo test case: simulates an installation with no email model. No email score is available.', 'email')];
      }
      return [{ ...scored(c.email, 'email'), demo_case_id: id }];
    },
    async destinationChecks(message, link) {
      const id = demoCaseIdFor(message);
      if (!id) {
        return [unavailable('demo_no_entry', 'No predefined Demo Model output for this message.', 'website')];
      }
      const c = DEMO_CASES[id];
      if (c.destinationsSimulate === 'model_missing') {
        return [unavailable('simulated_model_missing', 'Demo test case: simulates an installation with no URL model. No destination score is available.', 'website')];
      }
      const entry = c.destinations[link.destination];
      if (!entry) return [unavailable('demo_no_entry', 'No predefined Demo Model output for this destination.', 'website')];
      return [{ ...scored(entry, 'website'), demo_case_id: id }];
    },
  };
}
