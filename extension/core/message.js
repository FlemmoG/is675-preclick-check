// The normalized message format every page adapter produces ("preclick.message/1").
//
// {
//   schema: 'preclick.message/1',
//   source: { context: 'outlook_web' | 'localhost_sim', adapter: string },
//   message_key: string,          // hash of the visible content; used only to detect changes
//   demo_case_id: string | null,  // localhost simulation only
//   sender: { name, address },    // display only, never sent to a model
//   subject: string,
//   body_text: string,
//   links: [{ id, text, destination, destination_source, scheme,
//             preloaded_features?, preview_path? }],   // last two: localhost simulation only
//   input_issues: string[]        // e.g. 'body_unavailable', 'mail_system_banner_removed'
// }

export const MESSAGE_SCHEMA = 'preclick.message/1';
export const CONTEXTS = ['outlook_web', 'localhost_sim'];

export function validateMessage(m) {
  const errors = [];
  if (!m || typeof m !== 'object') return { ok: false, errors: ['not an object'] };
  if (m.schema !== MESSAGE_SCHEMA) errors.push(`schema must be ${MESSAGE_SCHEMA}`);
  if (!m.source || !CONTEXTS.includes(m.source.context)) errors.push('source.context is missing or unknown');
  if (typeof m.subject !== 'string') errors.push('subject must be a string');
  if (typeof m.body_text !== 'string') errors.push('body_text must be a string');
  if (!Array.isArray(m.links)) errors.push('links must be an array');
  else {
    for (const l of m.links) {
      if (typeof l.destination !== 'string' || !l.destination) errors.push('each link needs a destination');
    }
  }
  return { ok: errors.length === 0, errors };
}
