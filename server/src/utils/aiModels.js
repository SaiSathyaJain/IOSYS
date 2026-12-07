/**
 * Shared AI model lists.
 *
 * OpenRouter retires ":free" model slugs fairly often, and Groq decommissions
 * older models — when that happens every call site fails at once with an
 * unhelpful "model unavailable" error. Keeping the lists here means there is a
 * single place to update when a model goes away.
 *
 * Verified available on 2026-12-07 (nemotron-3-super-120b-a12b:free went
 * paid-only and was the default, so every chat started with a failure).
 */

// Text generation, in preference order. Each of these was confirmed with a real
// streaming request — note that a model can be listed as free by the /models
// endpoint and still 404 with "unavailable for free", so listing is not proof.
// These are reasoning models: when streaming they emit their thinking in a
// separate `reasoning` delta (the UI ignores it), but on non-streaming calls the
// prose can precede the JSON, so parsers must extract the {...} block.
//
// 'openrouter/free' is OpenRouter's own router: it picks whichever free model is
// up at the moment, so it is the last resort that survives individual slugs
// being retired.
export const OPENROUTER_TEXT_MODELS = [
    'nvidia/nemotron-3.5-lightning:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'nvidia/nemotron-3.5-super-vl:free',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'openrouter/free',
];

// Image-capable models. The gemma pair is often rate-limited (429) rather than
// retired, so it sits behind the nemotron vision models.
export const OPENROUTER_VISION_MODELS = [
    'nvidia/nemotron-3.5-super-vl:free',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'openrouter/free',
];

export const OPENROUTER_DEFAULT_MODEL = OPENROUTER_TEXT_MODELS[0];

// Models a client may explicitly request for the chat assistant.
export const ALLOWED_CHAT_MODELS = new Set([
    ...OPENROUTER_TEXT_MODELS,
    ...OPENROUTER_VISION_MODELS,
]);

// Groq alternatives, used first where a GROQ_API_KEY is configured.
export const GROQ_MODELS = [
    'openai/gpt-oss-20b',
    'openai/gpt-oss-120b',
    'qwen/qwen3.8-27b',
];

export const GROQ_DEFAULT_MODEL = GROQ_MODELS[0];
