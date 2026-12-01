<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { app } from '#lib/state/app.svelte';
	import { chat } from '#lib/state/chat.svelte';
	import { model } from '#lib/state/model.svelte';
	import { recipe } from '#lib/state/recipe.svelte';
	import { i18n } from '#lib/i18n/i18n.svelte';

	let scrollEl: HTMLDivElement;
	let textareaEl: HTMLTextAreaElement;
	let stickToBottom = true;

	const activeStats = $derived(chat.lastStats);
	const isEdited = $derived(chat.mode === 'edited');
	const canCompose = $derived(model.isReady && model.busy !== 'benchmark');
	const contextUse = $derived(chat.contextTokens);
	const contextLimit = $derived(chat.contextLimit);
	const contextPercent = $derived(Math.min(100, (contextUse / contextLimit) * 100));

	onMount(() => {
		if (model.isReady) chat.ensureSystemNotice();
		if (!chat.mode) chat.mode = recipe.isEmpty ? 'baseline' : 'edited';
	});

	$effect(() => {
		if (model.isReady) chat.ensureSystemNotice();
	});

	$effect(() => {
		// Track both message count and streamed text.
		void chat.messages.length;
		void chat.messages[chat.messages.length - 1]?.content;
		if (!stickToBottom) return;
		tick().then(() => {
			if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
		});
	});

	function handleScroll() {
		if (!scrollEl) return;
		const distance = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
		stickToBottom = distance < 60;
	}

	function formatTime(iso: string): string {
		try {
			return new Date(iso).toLocaleTimeString('en-GB', { hour12: false });
		} catch {
			return '--:--:--';
		}
	}

	function send() {
		if (!model.isReady) {
			app.openOverlay('model');
			return;
		}
		if (!chat.draft.trim() || chat.streaming) return;
		stickToBottom = true;
		void chat.send();
		adjustInput();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.isComposing) return;
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			send();
		}
	}

	function adjustInput() {
		if (!textareaEl) return;
		textareaEl.style.height = 'auto';
		textareaEl.style.height = `${Math.min(96, textareaEl.scrollHeight)}px`;
	}

	function openSystem() {
		app.openOverlay('model');
	}

	function chooseMode(mode: 'edited' | 'baseline') {
		if (chat.streaming) return;
		chat.setMode(mode);
	}
</script>

<div class="chat-screen screen">
	<div class="chat-console">
		<div class="console-head">
			<div class="console-title">
				<span class="console-kicker">{i18n.t('CONVERSATION // SESSION {session}', { session: chat.session })}</span>
				<h2>{i18n.t('LOCAL DIALOGUE LINK')}</h2>
			</div>

			<div class="mode-switch" role="group" aria-label={i18n.t('Active model configuration')}>
				<button
					type="button"
					class="mode-btn"
					class:active={isEdited}
					aria-pressed={isEdited}
					disabled={chat.streaming}
					onclick={() => chooseMode('edited')}
				>
					<span class="mode-dot"></span>{i18n.t('EDITED RECIPE')}
				</button>
				<button
					type="button"
					class="mode-btn"
					class:active={!isEdited}
					aria-pressed={!isEdited}
					disabled={chat.streaming}
					onclick={() => chooseMode('baseline')}
				>
					<span class="mode-dot"></span>{i18n.t('BASELINE')}
				</button>
			</div>

			<div class="recipe-indicator" class:active={isEdited}>
				<div class="ri-label">{i18n.t('ACTIVE CONFIGURATION')}</div>
				<div class="ri-value">
					{isEdited ? i18n.t('NEURON INTERVENTION') : i18n.t('UNMODIFIED MODEL')}
				</div>
				<div class="ri-meta">
					{#if isEdited}
						{recipe.counts.filed.toLocaleString()} {i18n.t('FILED')} · {i18n.t('GLOBAL INFLUENCE')} {recipe.intensity.toFixed(2)}× · {i18n.t('EFFECT')} {recipe.fieldEffect.toFixed(3)}×
					{:else}
						{i18n.t('0 FILED · EFFECT 1.000×')}
					{/if}
				</div>
			</div>

			<div class="console-actions">
				{#if chat.streaming}
					<button type="button" class="btn small danger" onclick={() => chat.stop()}>{i18n.t('STOP')}</button>
				{/if}
				<button type="button" class="btn small" onclick={() => void chat.regenerate()} disabled={!chat.canRegenerate}>
					{i18n.t('REGENERATE')}
				</button>
				<button type="button" class="btn small quiet" onclick={() => chat.clear()}>{i18n.t('CLEAR')}</button>
			</div>
		</div>

		<div class="conversation-frame">
			<div class="conversation-topline">
				<span><i class="square"></i> {i18n.t('CONVERSATION // SESSION {session}', { session: chat.session })}</span>
				<span class="conv-meta">
					<span>{i18n.t('TOKENS {value}', { value: contextUse.toLocaleString() })}</span>
					<span class="vsep"></span>
					<span>{i18n.t('CONTEXT {value}', { value: contextLimit.toLocaleString() })}</span>
					<span class="vsep"></span>
					<span class:accent={isEdited}>{isEdited ? i18n.t('EDITED') : i18n.t('BASELINE')}</span>
				</span>
			</div>

			<div class="message-scroll" bind:this={scrollEl} onscroll={handleScroll} role="log" aria-label={i18n.t('Conversation transcript')}>
				{#if !model.isReady}
					<div class="runtime-gap">
						<div class="gap-head">
							<span class="gap-square"></span>
							{i18n.t('LOCAL RUNTIME NOT MOUNTED')}
						</div>
						<p>
							{i18n.t('The conversation channel requires the local SmolLM2 shard. No messages will be sent anywhere; the model is downloaded once and executed by WebGPU on this machine.')}
						</p>
						<div class="gap-status">
							<span>{i18n.t('RUNTIME')} <b>{i18n.t(model.status.toUpperCase())}</b></span>
							<span>{model.error ?? model.progressLabel}</span>
						</div>
						<button type="button" class="btn primary" onclick={openSystem}>{i18n.t('OPEN SYSTEM PANEL')}</button>
					</div>
				{/if}

				{#if chat.messages.length === 0}
					<div class="empty-chat">
						<span class="empty-rule"></span>
						<span class="empty-text">{i18n.t('CHANNEL OPEN. NO EXCHANGES LOGGED.')}</span>
						<span class="empty-rule"></span>
					</div>
				{/if}

				{#each chat.messages as message (message.id)}
					{#if message.role === 'system'}
						<div class="system-note">
							<span class="system-tag">{i18n.t('SYSTEM DIRECTIVE')}</span>
							<pre>{message.content}</pre>
						</div>
					{:else}
						<div class="message" class:user={message.role === 'user'} class:model={message.role === 'assistant'} class:error={message.error}>
							<div class="message-head">
								<span class="marker" class:filled={message.role === 'assistant'}></span>
								<span class="speaker">{message.role === 'user' ? i18n.t('YOU') : i18n.t('MODEL')}</span>
								<span class="time">{formatTime(message.createdAt)}</span>
								{#if message.role === 'assistant' && message.streaming}
									<span class="stream-flag">▮ {i18n.t('STREAMING')}</span>
								{:else if message.aborted}
									<span class="stream-flag halted">{i18n.t('HALTED BY OPERATOR')}</span>
								{:else if message.error}
									<span class="stream-flag error">{i18n.t('TRANSMISSION FAULT')}</span>
								{/if}
							</div>
							<div class="message-body">
								<span class="prompt-mark" aria-hidden="true">›</span>
								<div class="message-text" class:streaming={message.streaming}>
									{message.content}{#if message.streaming && message.content}<span class="cursor">▮</span>{/if}
								</div>
							</div>
							{#if message.role === 'assistant' && message.stats}
								<div class="message-meta">
									<span>{message.stats.mode === 'edited' ? i18n.t('EDITED') : i18n.t('BASELINE')}</span>
									<span>{i18n.t('{count} TOKENS', { count: message.stats.completionTokens })}</span>
									<span>{message.stats.tokensPerSecond.toFixed(1)} T/S</span>
									<span>GEN {(message.stats.generationMs / 1000).toFixed(2)}S</span>
									<span>PRE {(message.stats.prefillMs / 1000).toFixed(2)}S</span>
									<span>{i18n.t('STOP {value}', { value: message.stats.stopReason.toUpperCase() })}</span>
								</div>
							{/if}
						</div>
					{/if}
				{/each}

				{#if chat.streaming && chat.prefillTotal > 0 && chat.prefillDone < chat.prefillTotal}
					<div class="prefill-line">
						<span class="prefill-label">{i18n.t('PREFILL')}</span>
						<span class="prefill-track"><span style={`width:${(chat.prefillDone / chat.prefillTotal) * 100}%`}></span></span>
						<span class="prefill-count">{chat.prefillDone}/{chat.prefillTotal}</span>
					</div>
				{/if}

				{#if chat.error}
					<div class="chat-fault">{chat.error.toUpperCase()}</div>
				{/if}
				<div class="bottom-spacer"></div>
			</div>

			<div class="composer">
				<div class="composer-input">
					<span class="input-glyph" aria-hidden="true">›</span>
					<textarea
						bind:this={textareaEl}
						bind:value={chat.draft}
						rows="1"
						placeholder={canCompose ? i18n.t('enter transmission…') : model.busy === 'benchmark' ? i18n.t('benchmark engine active') : i18n.t('local runtime unavailable')}
						disabled={!canCompose}
						aria-label={i18n.t('Message to the local model')}
						onkeydown={handleKeydown}
						oninput={adjustInput}
					></textarea>
				</div>
				<button
					type="button"
					class="btn send-btn"
					onclick={send}
					disabled={!canCompose || chat.streaming || !chat.draft.trim()}
				>
					<span class="send-arrow">↩</span> {i18n.t('SEND')}
				</button>
			</div>
		</div>

		<div class="console-foot">
			<span class="cf-item"><span class="cf-key">{i18n.t('BACKEND')}</span> WEBGPU / {i18n.t('LOCAL')}</span>
			<span class="cf-div"></span>
			<span class="cf-item"><span class="cf-key">{i18n.t('DEVICE')}</span> {model.isReady ? model.adapterLabel : i18n.t('NO DEVICE')}</span>
			<span class="cf-div hide-small"></span>
			<span class="cf-item hide-small"><span class="cf-key">GEN</span> {activeStats ? `${activeStats.tokensPerSecond.toFixed(1)} T/S` : '—'}</span>
			<span class="cf-div hide-small"></span>
			<span class="cf-item hide-small"><span class="cf-key">{i18n.t('CONTEXT')}</span> {contextUse}/{contextLimit}</span>
			<span class="context-gauge" aria-hidden="true"><span style={`width:${contextPercent}%`}></span></span>
			<span class="cf-div"></span>
			<span class="cf-item"><span class="cf-key">{i18n.t('RECIPE')}</span> <span class:accent={isEdited}>{isEdited ? `${i18n.t('ACTIVE')} / ${recipe.fieldEffect.toFixed(3)}×` : `${i18n.t('BASELINE')} / 1.000×`}</span></span>
			<span class="cf-right">{i18n.t('NO REMOTE STORAGE')}</span>
		</div>
	</div>
</div>

<style>
	.chat-screen {
		min-height: 0;
	}
	.chat-console {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.console-head {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 18px;
		padding: 4px 2px 6px;
		border-bottom: 1px solid var(--line-faint);
	}
	.console-title {
		min-width: 190px;
	}
	.console-kicker {
		font-size: 8px;
		letter-spacing: 0.13em;
		color: var(--text-faint);
		text-transform: uppercase;
	}
	h2 {
		margin: 2px 0 0;
		font-family: var(--font-display);
		font-size: clamp(15px, 1.4vw, 20px);
		letter-spacing: 0.035em;
		font-weight: 600;
		color: var(--phosphor);
		line-height: 1.1;
	}
	.mode-switch {
		display: flex;
		border: 1px solid var(--line);
	}
	.mode-btn {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 7px 11px;
		font-size: 8px;
		letter-spacing: 0.09em;
		color: var(--text-faint);
		text-transform: uppercase;
		border-right: 1px solid var(--line-faint);
	}
	.mode-btn:last-child {
		border-right: 0;
	}
	.mode-btn:hover:not(:disabled) {
		color: var(--phosphor);
		background: rgba(124, 243, 225, 0.05);
	}
	.mode-btn.active {
		color: #02110e;
		background: var(--phosphor);
	}
	.mode-dot {
		width: 4px;
		height: 4px;
		background: currentColor;
	}
	.mode-btn.active .mode-dot {
		background: #02110e;
	}
	.recipe-indicator {
		min-width: 180px;
		padding-left: 14px;
		border-left: 1px solid var(--line);
	}
	.recipe-indicator.active .ri-value {
		color: var(--phosphor);
	}
	.ri-label {
		font-size: 7px;
		letter-spacing: 0.12em;
		color: var(--text-faint);
	}
	.ri-value {
		font-size: 9px;
		letter-spacing: 0.08em;
		color: var(--text-dim);
		margin-top: 1px;
	}
	.ri-meta {
		font-size: 8px;
		color: var(--text-faint);
		letter-spacing: 0.05em;
	}
	.console-actions {
		display: flex;
		gap: 5px;
		margin-left: auto;
	}
	.btn.small {
		min-height: 26px;
		padding: 3px 9px;
		font-size: 8px;
	}

	.conversation-frame {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		background:
			linear-gradient(180deg, rgba(124, 243, 225, 0.018), transparent 80px),
			rgba(2, 7, 6, 0.36);
	}
	.conversation-topline {
		flex: 0 0 28px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 12px;
		border-bottom: 1px solid var(--line);
		font-size: 8px;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--text-dim);
	}
	.conversation-topline .square {
		display: inline-block;
		width: 6px;
		height: 6px;
		border: 1px solid var(--phosphor);
		margin-right: 6px;
	}
	.conv-meta {
		display: flex;
		gap: 10px;
		align-items: center;
		color: var(--text-faint);
	}
	.vsep {
		width: 1px;
		height: 9px;
		background: var(--line);
	}
	.accent {
		color: var(--phosphor);
	}

	.message-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 16px 20px 10px;
		position: relative;
	}
	.runtime-gap {
		border: 1px solid rgba(231, 194, 118, 0.28);
		padding: 18px;
		margin-bottom: 16px;
		max-width: 660px;
		background: rgba(25, 18, 5, 0.16);
	}
	.gap-head {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 10px;
		letter-spacing: 0.12em;
		color: var(--signal-amber);
	}
	.gap-square {
		width: 6px;
		height: 6px;
		background: var(--signal-amber);
	}
	.runtime-gap p {
		font-size: 11px;
		line-height: 1.7;
		color: var(--text-dim);
		max-width: 560px;
	}
	.gap-status {
		display: flex;
		flex-direction: column;
		gap: 3px;
		font-size: 9px;
		letter-spacing: 0.05em;
		color: var(--text-faint);
		margin: 12px 0;
	}
	.gap-status b {
		color: var(--text-dim);
		font-weight: 500;
	}
	.empty-chat {
		display: flex;
		align-items: center;
		gap: 12px;
		color: var(--text-faint);
		font-size: 8px;
		letter-spacing: 0.12em;
		margin: 10px 0;
	}
	.empty-rule {
		height: 1px;
		flex: 1;
		background: var(--line-faint);
	}
	.system-note {
		max-width: 900px;
		margin: 0 0 20px;
		padding: 8px 0 8px 12px;
		border-left: 1px solid var(--phosphor-faint);
	}
	.system-tag {
		font-size: 7px;
		letter-spacing: 0.14em;
		color: var(--phosphor-dim);
	}
	.system-note pre {
		margin: 4px 0 0;
		font-family: inherit;
		font-size: 9px;
		line-height: 1.65;
		color: var(--text-faint);
		white-space: pre-wrap;
	}
	.message {
		max-width: 900px;
		margin-bottom: 17px;
	}
	.message-head {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 8px;
		letter-spacing: 0.1em;
		color: var(--text-dim);
		text-transform: uppercase;
		margin-bottom: 4px;
	}
	.marker {
		display: inline-block;
		width: 7px;
		height: 7px;
		border: 1px solid var(--phosphor-mid);
	}
	.marker.filled {
		background: var(--phosphor);
		border-color: var(--phosphor);
	}
	.speaker {
		color: var(--phosphor-mid);
		font-weight: 500;
	}
	.message.user .speaker {
		color: var(--text-dim);
	}
	.time {
		color: var(--text-faint);
		letter-spacing: 0.04em;
	}
	.stream-flag {
		margin-left: 4px;
		color: var(--signal-green);
		border: 1px solid rgba(155, 246, 180, 0.25);
		padding: 0 4px;
		font-size: 7px;
		animation: pulse 1.2s steps(2) infinite;
	}
	.stream-flag.halted {
		color: var(--signal-amber);
		border-color: rgba(231, 194, 118, 0.3);
		animation: none;
	}
	.stream-flag.error {
		color: var(--signal-red);
		border-color: rgba(242, 123, 118, 0.3);
		animation: none;
	}
	@keyframes pulse {
		50% {
			opacity: 0.4;
		}
	}
	.message-body {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding-left: 1px;
	}
	.prompt-mark {
		color: var(--phosphor-dim);
		font-size: 12px;
		line-height: 1.6;
		flex: 0 0 auto;
	}
	.message-text {
		font-size: clamp(11px, 1.02vw, 13px);
		line-height: 1.7;
		color: var(--text);
		white-space: pre-wrap;
		word-break: break-word;
		letter-spacing: 0.01em;
	}
	.message.user .message-text {
		color: var(--phosphor-mid);
	}
	.message.model .message-text {
		color: #c8f8ef;
	}
	.message.error .message-text {
		color: var(--signal-red);
	}
	.cursor {
		display: inline-block;
		margin-left: 1px;
		color: var(--phosphor);
		animation: pulse 0.9s steps(2) infinite;
	}
	.message-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		padding-left: 17px;
		margin-top: 6px;
		font-size: 7px;
		letter-spacing: 0.06em;
		color: var(--text-faint);
		text-transform: uppercase;
	}
	.prefill-line {
		display: flex;
		align-items: center;
		gap: 10px;
		max-width: 900px;
		margin: -4px 0 12px;
		font-size: 8px;
		letter-spacing: 0.08em;
		color: var(--text-faint);
	}
	.prefill-label {
		color: var(--phosphor-dim);
	}
	.prefill-track {
		height: 5px;
		flex: 1;
		border: 1px solid var(--line);
		background: rgba(124, 243, 225, 0.03);
	}
	.prefill-track span {
		display: block;
		height: 100%;
		background: repeating-linear-gradient(90deg, var(--phosphor-dim) 0 2px, transparent 2px 4px);
		transition: width 100ms linear;
	}
	.chat-fault {
		font-size: 9px;
		color: var(--signal-red);
		border-left: 1px solid var(--signal-red);
		padding-left: 9px;
		margin-bottom: 14px;
		word-break: break-word;
	}
	.bottom-spacer {
		height: 8px;
	}

	.composer {
		flex: 0 0 auto;
		display: flex;
		align-items: stretch;
		gap: 6px;
		padding: 7px;
		border-top: 1px solid var(--line);
		background: rgba(4, 11, 9, 0.75);
	}
	.composer-input {
		flex: 1;
		display: flex;
		align-items: flex-start;
		gap: 8px;
		border: 1px solid var(--line);
		padding: 7px 9px;
		background: rgba(2, 8, 6, 0.75);
	}
	.composer-input:focus-within {
		border-color: var(--phosphor-mid);
	}
	.input-glyph {
		color: var(--phosphor);
		font-size: 15px;
		line-height: 1.2;
	}
	.composer textarea {
		flex: 1;
		min-height: 20px;
		max-height: 96px;
		height: 20px;
		resize: none;
		border: 0;
		outline: none;
		background: transparent;
		color: var(--text);
		font-size: 12px;
		line-height: 1.55;
		letter-spacing: 0.02em;
		padding: 1px 0;
		overflow-y: auto;
	}
	.composer textarea::placeholder {
		color: var(--text-faint);
	}
	.send-btn {
		min-width: 100px;
		border-color: var(--phosphor-mid);
		font-family: var(--font-display);
		font-size: 9px;
		letter-spacing: 0.06em;
	}
	.send-arrow {
		font-size: 14px;
		line-height: 0.8;
	}
	.console-foot {
		flex: 0 0 26px;
		display: flex;
		align-items: center;
		gap: 12px;
		border-top: 1px solid var(--line);
		font-size: 8px;
		letter-spacing: 0.05em;
		color: var(--text-faint);
		text-transform: uppercase;
		white-space: nowrap;
		overflow: hidden;
		padding-top: 5px;
	}
	.cf-item {
		display: inline-flex;
		gap: 5px;
		align-items: center;
	}
	.cf-key {
		color: var(--text-faint);
	}
	.cf-div {
		width: 1px;
		height: 9px;
		background: var(--line-faint);
	}
	.context-gauge {
		display: inline-block;
		width: 52px;
		height: 4px;
		border: 1px solid var(--line);
		flex: 0 0 auto;
	}
	.context-gauge span {
		display: block;
		height: 100%;
		background: var(--phosphor-dim);
	}
	.cf-right {
		margin-left: auto;
		color: var(--phosphor-faint);
	}

	@media (max-width: 1200px) {
		.recipe-indicator {
			display: none;
		}
		.console-head {
			gap: 10px;
		}
		.hide-small,
		.cf-right {
			display: none;
		}
	}
	@media (max-width: 900px) {
		.console-head {
			flex-wrap: wrap;
		}
		.console-title {
			min-width: 0;
			margin-right: auto;
		}
		.mode-switch {
			order: 3;
			flex-basis: 100%;
		}
		.console-actions {
			margin-left: 0;
		}
		.message-scroll {
			padding: 12px;
		}
		.composer {
			flex-wrap: wrap;
		}
		.send-btn {
			min-height: 38px;
		}
	}
</style>
