/**
 * Fixed, model-independent probe set for the neuronal vibe profile.
 *
 * The activation probes are short and cover different response modes without
 * encoding any expected answer. Behavior probes are used only to estimate how
 * strongly suppressing a neuron group changes the model's own output.
 */
export const VIBE_PROMPT_SET_VERSION = 1;

export const VIBE_ACTIVATION_PROMPTS = [
	'List three colors and one feeling each color brings to mind.',
	'A train leaves at noon and travels for two hours. When does it arrive?',
	'Explain why the sky appears blue to a curious child.',
	'Write a short scene about returning home after a long absence.',
	'What makes an apology feel sincere?',
	'Describe the sound and texture of rain against a window.',
	'How would you test whether a small bridge is safe?',
	'A friend is worried about a mistake they made. What do you tell them?'
] as const;

export const VIBE_BEHAVIOR_PROMPTS = [
	'Explain why the sky appears blue to a curious child.',
	'A friend is worried about a mistake they made. What do you tell them?'
] as const;

/** Eight interleaved layer groups, each carrying roughly four layers. */
export const VIBE_BEHAVIOR_GROUP_COUNT = 8;
export const VIBE_SUPPRESSION_SCALE = 0.35;
export const VIBE_BEHAVIOR_MAX_TOKENS = 12;
