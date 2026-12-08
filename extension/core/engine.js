// The single analysis path used for every page type (real Outlook Web and the localhost
// simulation). Page adapters only produce a normalized message (core/message.js); everything
// from here on (provider choice, input checks, thresholds, warnings, comparison) is shared.

import { validateMessage } from './message.js';

export const PROVIDER_MODES = {
  team: 'Team models only',
  demo: 'Demo Model (illustrative)',
  team_with_demo_fallback: 'Team models, Demo Model where a team model is missing',
};

const MAX_DESTINATIONS = 12;
// Team outcomes with these codes mean "the model is missing or unusable", the only case where
// the explicit fallback mode may substitute a Demo Model value (labeled as a fallback).
const MODEL_MISSING_CODES = new Set(['no_model_installed', 'invalid', 'unresolved', 'parity_failed', 'runtime_unavailable']);

/** Turn a provider outcome into a displayable check result with a decision (if a threshold exists). */
export function finalizeCheck(o) {
  if (o.status !== 'scored') return { ...o, score: null, decision: null, warning: false };
  if (typeof o.score !== 'number' || !Number.isFinite(o.score) || o.score < 0 || o.score > 1) {
    return { ...o, status: 'error', code: 'invalid_score', text: `The model returned ${o.score}, which is not a score from 0 to 1. It is not displayed.`, score: null, decision: null, warning: false };
  }
  const t = o.threshold;
  const hasT = t && typeof t.value === 'number' && Number.isFinite(t.value);
  // Default rule: score ≥ threshold warns. A package may declare "greater_than" (ties are legitimate).
  const meets = hasT && (t.strict ? o.score > t.value : o.score >= t.value);
  const decision = hasT ? (meets ? 'meets_threshold' : 'below_threshold') : null;
  return { ...o, threshold: hasT ? t : null, decision, warning: decision === 'meets_threshold' };
}

async function withFallback(mode, primary, fallback) {
  const out = await primary();
  if (mode !== 'team_with_demo_fallback') return out;
  if (out.some((o) => o.status === 'scored')) return out;
  if (!out.every((o) => MODEL_MISSING_CODES.has(o.code))) return out;
  const fb = await fallback();
  return out.concat(fb.map((o) => ({ ...o, source: o.source === 'demo_model' ? 'demo_fallback' : o.source, fallback_reason: out.map((x) => x.text).join(' ') })));
}

function isWeb(link) {
  return /^https?:$/.test(link.scheme || '');
}

/**
 * Analyze one normalized message.
 * opts = { mode, providers: { demo, team }, now? }
 */
export async function analyzeMessage(message, opts) {
  const v = validateMessage(message);
  if (!v.ok) {
    return { schema: 'preclick.result/1', ok: false, error: { code: 'invalid_message', text: `The page adapter produced an invalid message: ${v.errors.join(' ')}` } };
  }
  const mode = PROVIDER_MODES[opts.mode] ? opts.mode : 'team';
  const { demo, team } = opts.providers;
  const primary = mode === 'demo' ? demo : team;
  const context = message.source.context;

  // Defense in depth: stored feature records are only honoured in the local simulation.
  const links = (message.links || []).map((l) => (context === 'localhost_sim' ? l : { ...l, preloaded_features: null, preview_path: null }));
  const msg = { ...message, links };

  const result = {
    schema: 'preclick.result/1',
    ok: true,
    analyzed_at: (opts.now || new Date()).toISOString(),
    provider_mode: mode,
    page_context: context,
    message_key: message.message_key,
    email: null,
    destinations: null,
    comparison: null,
  };

  // ---- Email check ----
  const bodyMissing = (message.input_issues || []).includes('body_unavailable');
  if (bodyMissing || (!message.subject && !message.body_text)) {
    result.email = { status: 'unavailable', code: 'missing_input', text: bodyMissing ? 'The message body could not be read from the page, so the email model has no input.' : 'Neither a subject nor a body could be read from the page.', checks: [] };
  } else {
    const checks = await withFallback(mode, () => primary.emailChecks(msg), () => demo.emailChecks(msg));
    result.email = { status: 'ok', checks: checks.map(finalizeCheck) };
  }

  // ---- Destination check ----
  if (bodyMissing) {
    result.destinations = { status: 'unavailable', code: 'missing_input', text: 'The message body could not be read, so its links are unknown.', items: [], skipped: [] };
  } else {
    const web = [];
    const skipped = [];
    const seen = new Set();
    for (const l of links) {
      if (!isWeb(l)) { skipped.push({ ...l, reason: l.scheme === 'mailto:' ? 'Email address link, not a web destination.' : `Not a web destination (${l.scheme || 'unknown scheme'}).` }); continue; }
      if (seen.has(l.destination)) continue;
      seen.add(l.destination);
      web.push(l);
    }
    if (!web.length) {
      result.destinations = { status: 'no_destination', text: 'No destination to analyze', items: [], skipped };
    } else {
      const items = [];
      for (const l of web.slice(0, MAX_DESTINATIONS)) {
        const checks = await withFallback(mode, () => primary.destinationChecks(msg, l), () => demo.destinationChecks(msg, l));
        items.push({ link_id: l.id, text: l.text, destination: l.destination, destination_source: l.destination_source, preview_path: l.preview_path || null, checks: checks.map(finalizeCheck) });
      }
      result.destinations = {
        status: 'ok',
        items,
        skipped,
        truncated: web.length > MAX_DESTINATIONS ? web.length - MAX_DESTINATIONS : 0,
      };
    }
  }

  // ---- Comparison (decisions only; never a combined score) ----
  const emailDecided = (result.email.checks || []).filter((c) => c.decision);
  const destDecided = (result.destinations.items || []).flatMap((i) => i.checks).filter((c) => c.decision);
  if (emailDecided.length && destDecided.length) {
    const emailWarns = emailDecided.some((c) => c.warning);
    const destWarns = destDecided.some((c) => c.warning);
    result.comparison = { email_warns: emailWarns, destination_warns: destWarns, disagree: emailWarns !== destWarns };
  }
  result.any_warning = [...(result.email.checks || []), ...(result.destinations.items || []).flatMap((i) => i.checks)].some((c) => c.warning);
  return result;
}
