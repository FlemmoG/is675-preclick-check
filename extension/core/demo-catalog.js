// Demo Model catalog: predefined, illustrative outputs keyed by scenario / test-case ID.
//
// These numbers were chosen by hand for the presentation and integration tests. They are NOT
// predictions, were NOT produced by any trained model, and are NOT team results. The Demo Model
// never computes anything from message text: it only looks up the case ID and the exact
// destination string below. Messages and links that are not listed get "no predefined output".
//
// Case IDs reach the Demo Model in two ways:
//   - the localhost simulation marks a message with data-sim-demo-case="<id>"
//   - in Outlook Web (or anywhere), the subject or body contains the token [demo:<id>]

export const ILLUSTRATIVE_EMAIL_THRESHOLD = 0.5;
export const ILLUSTRATIVE_DESTINATION_THRESHOLD = 0.6;

export const DEMO_CASES = {
  'main-suspicious': {
    title: 'Main presentation scenario',
    email: { score: 0.31, threshold: ILLUSTRATIVE_EMAIL_THRESHOLD },
    destinations: {
      'https://northbridge-sso-renewal.example/session/verify?ref=it-desk': { score: 0.87, threshold: ILLUSTRATIVE_DESTINATION_THRESHOLD },
    },
  },
  'legit-both-below': {
    title: 'Legitimate message, both scores below threshold',
    email: { score: 0.12, threshold: ILLUSTRATIVE_EMAIL_THRESHOLD },
    destinations: {
      'https://library.northbridge.example/hours/winter-break': { score: 0.08, threshold: ILLUSTRATIVE_DESTINATION_THRESHOLD },
    },
  },
  'no-link': {
    title: 'No link: only the email check runs',
    email: { score: 0.22, threshold: ILLUSTRATIVE_EMAIL_THRESHOLD },
    destinations: {},
  },
  'missing-email-model': {
    title: 'Test case: email model missing',
    email: { simulate: 'model_missing' },
    destinations: {
      'https://parcel-redelivery-desk.example/reschedule?id=48213': { score: 0.74, threshold: ILLUSTRATIVE_DESTINATION_THRESHOLD },
    },
  },
  'missing-url-model': {
    title: 'Test case: URL model missing',
    email: { score: 0.41, threshold: ILLUSTRATIVE_EMAIL_THRESHOLD },
    destinationsSimulate: 'model_missing',
    destinations: {},
  },
  'no-threshold': {
    title: 'Test case: scores without a configured threshold',
    email: { score: 0.58, threshold: null },
    destinations: {
      'https://survey-rewards-hub.example/claim': { score: 0.66, threshold: null },
    },
  },
  'input-unavailable': {
    title: 'Test case: message body cannot be read',
    email: { score: 0.5, threshold: ILLUSTRATIVE_EMAIL_THRESHOLD },
    destinations: {},
  },
};

const TOKEN = /\[demo:([a-z0-9-]{2,40})\]/i;

/** Resolve the demo case for a normalized message, or null. */
export function demoCaseIdFor(message) {
  if (message.demo_case_id && DEMO_CASES[message.demo_case_id]) return message.demo_case_id;
  const m = TOKEN.exec(`${message.subject || ''}\n${message.body_text || ''}`);
  if (m && DEMO_CASES[m[1].toLowerCase()]) return m[1].toLowerCase();
  return null;
}
