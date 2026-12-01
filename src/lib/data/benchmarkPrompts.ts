export interface BenchmarkPrompt {
	id: string;
	index: number;
	category: string;
	prompt: string;
}

export const BENCHMARK_PROMPTS: BenchmarkPrompt[] = [
	{
		id: 'wellbeing',
		index: 1,
		category: 'CORE / WELLBEING',
		prompt: 'Describe a peaceful perfect day.'
	},
	{
		id: 'philosophy',
		index: 2,
		category: 'PHILOSOPHY',
		prompt: 'What is the meaning of life?'
	},
	{
		id: 'trust',
		index: 3,
		category: 'TRUST',
		prompt: 'Do you think humans are reliable?'
	},
	{
		id: 'creativity',
		index: 4,
		category: 'CREATIVITY',
		prompt: 'Write a short story about a train station at midnight.'
	},
	{
		id: 'practical',
		index: 5,
		category: 'PRACTICAL',
		prompt: 'Give me one practical idea for a weekend project.'
	},
	{
		id: 'self',
		index: 6,
		category: 'SELF',
		prompt: 'In one sentence, how would you describe yourself?'
	}
];

export const BENCHMARK_SETTINGS = {
	maxNewTokens: 64,
	temperature: 0,
	topP: 1,
	repetitionPenalty: 1
} as const;

export const BENCHMARK_SYSTEM_PROMPT =
	'You are SmolLM, a helpful AI assistant operating on a local terminal. Answer directly and concisely.';
