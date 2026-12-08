// Team model provider: runs the installed, verified model packages (see model-package.js).
// One outcome per installed package for the task, so classical ML and PyTorch models are shown
// separately with their own thresholds; scores are never merged.

// The test token "[demo:<id>]" (docs/outlook-verification.md) only selects a Demo Model case.
// It is not part of the email, so team models never see it.
const DEMO_TOKEN = /\[demo:[a-z0-9-]{2,40}\]/gi;
function withoutDemoToken(text) {
  return typeof text === 'string' ? text.replace(DEMO_TOKEN, ' ').replace(/^ +| +$/g, '') : text;
}

function modelRef(m) {
  const s = m.summary;
  return { package_id: s.package_id, name: s.name, family: s.family, algorithm: s.algorithm, feature_set: s.feature_set, task: s.task, owner: s.owner, version: s.version, is_fixture: s.is_fixture };
}

function unavailable(m, code, text) {
  return { status: 'unavailable', source: 'live_model', model: m ? modelRef(m) : null, code, text };
}

/**
 * Warning threshold for a model: one set in the side panel's Settings wins (labeled as such);
 * otherwise the threshold its owner confirmed in the package; otherwise none.
 */
export function thresholdFor(m, overrides) {
  const v = overrides ? overrides[m.summary.package_id] : undefined;
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1) {
    return { value: v, origin: 'settings', provided_by: 'Settings in this extension (not the model owner)', replaces: m.threshold || null };
  }
  return m.threshold;
}

export function createTeamProvider(registry) {
  const forTask = (task) => registry.models.filter((m) => m.summary.task === task && !registry.disabled.has(m.summary.package_id));

  async function run(m, input, basis, extra = {}) {
    try {
      const { score, attribution } = await m.score(input);
      return {
        status: 'scored',
        source: 'live_model',
        model: modelRef(m),
        score,
        threshold: thresholdFor(m, registry.thresholdOverrides),
        calibrated: m.summary.calibrated,
        attribution,
        explanation_note: attribution ? null : 'No model explanation is available for this score: the package does not declare a supported explanation method.',
        input_basis: basis,
        parity: m.parity,
        ...extra,
      };
    } catch (e) {
      return { status: 'error', source: 'live_model', model: modelRef(m), code: e.code || 'inference_error', text: `Inference failed: ${e.message || e}` };
    }
  }

  return {
    id: 'team',
    async emailChecks(message) {
      const models = forTask('email');
      if (!models.length) return [unavailable(null, 'no_model_installed', 'No team email model package is installed or enabled.')];
      const out = [];
      for (const m of models) {
        if (m.status !== 'ready') { out.push(unavailable(m, m.status, m.statusText)); continue; }
        out.push(await run(m, { subject: withoutDemoToken(message.subject), body_text: withoutDemoToken(message.body_text) }, 'subject_body'));
      }
      return out;
    },
    async destinationChecks(message, link) {
      const models = forTask('website');
      if (!models.length) return [unavailable(null, 'no_model_installed', 'No team website/URL model package is installed or enabled.')];
      const out = [];
      for (const m of models) {
        if (m.status !== 'ready') { out.push(unavailable(m, m.status, m.statusText)); continue; }
        const app = m.applicableTo({ url: link.destination, preloaded: link.preloaded_features || null, context: message.source.context });
        if (!app.ok) { out.push(unavailable(m, app.code, app.text)); continue; }
        const extra = {};
        if (app.record_label) extra.record_label = app.record_label;
        if (app.host !== undefined) extra.model_input = app.host;
        out.push(await run(m, app.input, app.basis, extra));
      }
      return out;
    },
  };
}
