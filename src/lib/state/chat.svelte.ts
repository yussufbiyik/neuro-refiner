import { SYSTEM_PROMPT } from '#lib/core/constants';
import type { ChatMessage, GenerationResult } from '#lib/inference/types';
import { app } from './app.svelte';
import { model } from './model.svelte';
import { recipe } from './recipe.svelte';
import { vibe } from './vibe.svelte';
import { i18n } from '#lib/i18n/i18n.svelte';
import { MODEL_SPEC } from '#lib/core/constants';

export type ChatMode = 'edited' | 'baseline';

export interface ChatEntry {
	id: string;
	role: 'user' | 'assistant' | 'system';
	content: string;
	createdAt: string;
	streaming?: boolean;
	aborted?: boolean;
	error?: boolean;
	tokens?: number;
	stats?: ChatStats;
}

export interface ChatStats {
	promptTokens: number;
	completionTokens: number;
	prefillMs: number;
	generationMs: number;
	totalMs: number;
	tokensPerSecond: number;
	stopReason: GenerationResult['stopReason'];
	mode: ChatMode;
	recipeFiled: number;
	recipeEffect: number;
}

const SYSTEM_ENTRY_ID = 'system-directive';
const MAX_NEW_TOKENS = 256;
const sessionNumber = Math.floor(1000 + Math.random() * 9000);

function entryId() {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

class ChatStore {
	session = String(sessionNumber).padStart(4, '0');
	mode = $state<ChatMode>('edited');
	messages = $state<ChatEntry[]>([]);
	streaming = $state(false);
	prefillDone = $state(0);
	prefillTotal = $state(0);
	streamingStartedAt = $state(0);
	firstTokenAt = $state(0);
	lastStats = $state<ChatStats | null>(null);
	error = $state<string | null>(null);
	contextTokens = $state(0);
	draft = $state('');
	private abortController: AbortController | null = null;
	private pendingStream = '';
	private rafHandle: number | null = null;
	private currentMode: ChatMode = 'edited';

	get isGenerating() {
		return this.streaming;
	}

	get canRegenerate() {
		return !this.streaming && this.messages.some((message) => message.role === 'assistant');
	}

	get activeRecipeLabel() {
		if (this.mode === 'baseline') return 'BASELINE / UNMODIFIED';
		return recipe.isEmpty ? 'EDITED / NO FILED NEURONS' : 'EDITED / RECIPE APPLIED';
	}

	ensureSystemNotice() {
		if (this.messages.some((message) => message.id === SYSTEM_ENTRY_ID)) return;
		this.messages = [
			{
				id: SYSTEM_ENTRY_ID,
				role: 'system',
				content:
					'LOCAL INFERENCE LINK ESTABLISHED.\n' +
					`SYSTEM DIRECTIVE: ${SYSTEM_PROMPT}\n` +
					'NO MESSAGES ARE TRANSMITTED. ALL TOKENS ARE GENERATED ON THIS DEVICE.',
				createdAt: new Date().toISOString()
			},
			...this.messages
		];
	}

	setMode(mode: ChatMode) {
		if (this.streaming) return;
		this.mode = mode;
	}

	async send(textOverride?: string) {
		const content = (textOverride ?? this.draft).trim();
		if (!content || this.streaming) return;
		if (!model.requireRuntime()) return;
		await vibe.pause();
		if (!model.acquire('chat')) {
			app.notify(i18n.t('ANOTHER INFERENCE TASK IS ACTIVE'), 'warn');
			return;
		}
		this.draft = '';
		this.error = null;
		this.ensureSystemNotice();
		const userEntry: ChatEntry = {
			id: entryId(),
			role: 'user',
			content,
			createdAt: new Date().toISOString()
		};
		const assistantEntry: ChatEntry = {
			id: entryId(),
			role: 'assistant',
			content: '',
			createdAt: new Date().toISOString(),
			streaming: true
		};
		this.messages = [...this.messages, userEntry, assistantEntry];
		await this.run(assistantEntry);
	}

	async regenerate() {
		if (this.streaming) return;
		const lastAssistant = [...this.messages].reverse().find((message) => message.role === 'assistant');
		if (!lastAssistant || !model.requireRuntime()) return;
		await vibe.pause();
		if (!model.acquire('chat')) {
			app.notify(i18n.t('ANOTHER INFERENCE TASK IS ACTIVE'), 'warn');
			return;
		}
		this.messages = this.messages.filter((message) => message.id !== lastAssistant.id);
		const assistantEntry: ChatEntry = {
			id: entryId(),
			role: 'assistant',
			content: '',
			createdAt: new Date().toISOString(),
			streaming: true
		};
		this.messages = [...this.messages, assistantEntry];
		await this.run(assistantEntry);
	}

	private async run(assistantEntry: ChatEntry) {
		const request: ChatMessage[] = this.messages
			.filter((message) => message.role !== 'system' && message.id !== assistantEntry.id)
			.map((message) => ({ role: message.role as 'user' | 'assistant', content: message.content }));
		const scales = this.mode === 'edited' ? recipe.buildScales() : null;
		this.currentMode = this.mode;
		this.streaming = true;
		this.prefillDone = 0;
		this.prefillTotal = 0;
		this.streamingStartedAt = performance.now();
		this.firstTokenAt = 0;
		this.error = null;
		this.pendingStream = '';
		this.abortController = new AbortController();
		const filedAtStart = recipe.totalFiled;
		const effectAtStart = recipe.fieldEffect;
		try {
			const result = await model.engine.generate(
				request,
				{
					maxNewTokens: MAX_NEW_TOKENS,
					temperature: 0.7,
					topP: 0.9,
					repetitionPenalty: 1.1,
					neuronScales: scales
				},
				{
					onPrefill: (done, total) => {
						this.prefillDone = done;
						this.prefillTotal = total;
					},
					onToken: (text, _token, _count) => {
						if (!this.firstTokenAt) this.firstTokenAt = performance.now();
						this.pendingStream += text;
						this.scheduleStreamFlush();
					},
					onWarning: (message) => app.notify(message, 'warn')
				},
				this.abortController.signal
			);
			this.flushStream();
			const target = this.messages.find((message) => message.id === assistantEntry.id);
			if (target) {
				target.streaming = false;
				target.aborted = result.stopReason === 'aborted';
				target.tokens = result.completionTokens;
				if (result.text) {
					target.content = result.text;
				}
				if (!target.content.trim()) {
					target.content = '[NO CONTENT — THE MODEL RETURNED AN END TOKEN]';
					target.error = true;
				}
				target.stats = {
					promptTokens: result.promptTokens,
					completionTokens: result.completionTokens,
					prefillMs: result.prefillMs,
					generationMs: result.generationMs,
					totalMs: result.totalMs,
					tokensPerSecond: result.tokensPerSecond,
					stopReason: result.stopReason,
					mode: this.currentMode,
					recipeFiled: filedAtStart,
					recipeEffect: effectAtStart
				};
				this.lastStats = target.stats;
			}
			this.streaming = false;
			this.contextTokens = model.engine.countChatTokens(this.activeRequestMessages());
		} catch (error) {
			this.flushStream();
			const message = error instanceof Error ? error.message : String(error);
			this.error = message;
			const target = this.messages.find((entry) => entry.id === assistantEntry.id);
			if (target) {
				target.streaming = false;
				target.error = true;
				target.aborted = message.toLowerCase().includes('abort');
				if (!target.content) target.content = `[GENERATION FAILED — ${message.toUpperCase()}]`;
			}
			app.notify(i18n.t('INFERENCE HALTED — SYSTEM REPORTED AN ERROR'), 'error');
			this.streaming = false;
		} finally {
			model.release('chat');
			vibe.resume();
			this.abortController = null;
			this.prefillDone = 0;
			this.prefillTotal = 0;
			if (this.rafHandle !== null) {
				cancelAnimationFrame(this.rafHandle);
				this.rafHandle = null;
			}
		}
	}

	private activeRequestMessages(): ChatMessage[] {
		return this.messages
			.filter((message) => message.role !== 'system' && !message.streaming)
			.map((message) => ({ role: message.role as 'user' | 'assistant', content: message.content }));
	}

	private scheduleStreamFlush() {
		if (this.rafHandle !== null) return;
		this.rafHandle = requestAnimationFrame(() => {
			this.rafHandle = null;
			this.flushStream();
		});
	}

	private flushStream() {
		if (!this.pendingStream) return;
		const text = this.pendingStream;
		this.pendingStream = '';
		const last = this.messages[this.messages.length - 1];
		if (last && last.role === 'assistant') {
			last.content += text;
		}
	}

	stop() {
		this.abortController?.abort();
	}

	clear() {
		if (this.streaming) this.stop();
		this.messages = [];
		this.lastStats = null;
		this.contextTokens = 0;
		this.error = null;
		if (model.isReady) this.ensureSystemNotice();
	}

	get contextLimit() {
		return model.runtime?.context ?? MODEL_SPEC.runtimeContext;
	}

	get hardwareLabel() {
		return model.adapterLabel;
	}
}

export const chat = new ChatStore();
