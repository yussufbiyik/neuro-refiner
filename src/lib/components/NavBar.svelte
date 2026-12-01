<script lang="ts">
	import { app } from '#lib/state/app.svelte';
	import { model } from '#lib/state/model.svelte';
	import { recipe } from '#lib/state/recipe.svelte';
	import { chat } from '#lib/state/chat.svelte';
	import { benchmark } from '#lib/state/benchmark.svelte';
	import { i18n } from '#lib/i18n/i18n.svelte';
	import type { ScreenId } from '#lib/core/constants';

	const items: { id: ScreenId; key: string; label: string }[] = [
		{ id: 'refine', key: '1', label: 'REFINE' },
		{ id: 'chat', key: '2', label: 'CHAT' },
		{ id: 'benchmark', key: '3', label: 'BENCHMARK' }
	];

	let resetArmed = $state(false);
	let resetTimer: ReturnType<typeof setTimeout> | null = null;
	const resetDisabled = $derived(
		chat.streaming || benchmark.running || model.busy !== null || !recipe.hydrated
	);

	function armReset() {
		if (resetDisabled) return;
		if (resetTimer) clearTimeout(resetTimer);
		if (!resetArmed) {
			resetArmed = true;
			resetTimer = setTimeout(() => {
				resetArmed = false;
				resetTimer = null;
			}, 4200);
			return;
		}
		resetTimer = null;
		resetArmed = false;
		recipe.resetToEmpty('');
		chat.clear();
		chat.mode = 'edited';
		benchmark.reset();
		app.runEpoch++;
		app.navigate('refine');
		app.notify(i18n.t('NEW RUN READY — MODEL REMAINS LOADED'), 'ok');
	}
</script>

<nav class="nav-bar" aria-label="Workstation sections">
	<div class="nav-main">
		{#each items as item}
			<button
				type="button"
				class="nav-item"
				class:active={app.screen === item.id}
				aria-current={app.screen === item.id ? 'page' : undefined}
				onclick={() => app.navigate(item.id)}
			>
				<span class="key">[{item.key}]</span>
				<span class="txt">{i18n.t(item.label)}</span>
				{#if item.id === 'chat' && (model.status === 'unsupported' || model.status === 'error')}
					<span class="nav-alert">!</span>
				{/if}
			</button>
		{/each}
	</div>
	<div class="nav-side">
		<button
			type="button"
			class="reset-run"
			class:armed={resetArmed}
			disabled={resetDisabled}
			title={resetDisabled ? i18n.t('Halt active inference before starting a new run') : resetArmed ? i18n.t('Click again to clear the field and start fresh') : i18n.t('Clear the field and start a new run; the model stays loaded')}
			aria-label={resetArmed ? i18n.t('Confirm new run') : i18n.t('Start a fresh run')}
			onclick={armReset}
		>
			<span class="reset-icon">↺</span>
			{resetArmed ? i18n.t('CONFIRM RESET') : i18n.t('RESET RUN')}
		</button>
		<button type="button" class="nav-item side" onclick={() => app.openOverlay('recipes')}>
			<span class="txt">{i18n.t('RECIPES')}</span>
		</button>
		<button type="button" class="nav-item side" onclick={() => app.openOverlay('model')}>
			<span class="txt">{i18n.t('SYSTEM')}</span>
		</button>
		<div class="lang-switch" role="group" aria-label={i18n.t('LANGUAGE')}>
			<button
				type="button"
				class:active={i18n.lang === 'en'}
				aria-pressed={i18n.lang === 'en'}
				onclick={() => i18n.set('en')}
			>EN</button>
			<button
				type="button"
				class:active={i18n.lang === 'tr'}
				aria-pressed={i18n.lang === 'tr'}
				onclick={() => i18n.set('tr')}
			>TR</button>
		</div>
	</div>
</nav>

<style>
	.nav-bar {
		flex: 0 0 auto;
		display: flex;
		align-items: stretch;
		justify-content: space-between;
		min-height: var(--nav-h);
		border-bottom: 1px solid var(--line);
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
	}
	.nav-bar::-webkit-scrollbar {
		display: none;
	}
	.nav-main,
	.nav-side {
		display: flex;
		align-items: stretch;
		min-width: max-content;
	}
	.nav-item {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 0 18px;
		border-right: 1px solid var(--line-faint);
		color: var(--phosphor-mid);
		font-size: 10px;
		letter-spacing: 0.12em;
		white-space: nowrap;
		transition:
			background 100ms linear,
			color 100ms linear;
	}
	.nav-item.side {
		border-right: 0;
		border-left: 1px solid var(--line-faint);
		color: var(--text-dim);
		padding: 0 13px;
	}
	.reset-run {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 12px;
		border-left: 1px solid var(--line-faint);
		border-right: 1px solid var(--line-faint);
		color: var(--signal-red-dim);
		font-size: 8px;
		letter-spacing: 0.09em;
		white-space: nowrap;
	}
	.reset-run:hover:not(:disabled) {
		color: var(--signal-red);
		background: rgba(242, 123, 118, 0.06);
	}
	.reset-run.armed {
		color: var(--void);
		background: var(--signal-red);
		border-color: var(--signal-red);
		animation: reset-pulse 0.8s steps(2) infinite;
	}
	.reset-run:disabled {
		color: var(--text-faint);
		opacity: 0.5;
		cursor: not-allowed;
	}
	.lang-switch {
		display: flex;
		align-items: center;
		border-left: 1px solid var(--line-faint);
		padding: 0 6px;
		gap: 3px;
	}
	.lang-switch button {
		font-size: 8px;
		letter-spacing: 0.08em;
		color: var(--text-faint);
		border: 1px solid transparent;
		padding: 1px 4px;
		line-height: 1.2;
	}
	.lang-switch button:hover {
		color: var(--phosphor);
	}
	.lang-switch button.active {
		color: var(--phosphor);
		border-color: var(--line-strong);
		background: rgba(124, 243, 225, 0.06);
	}
	.reset-icon {
		font-size: 13px;
		line-height: 1;
	}
	@keyframes reset-pulse {
		50% {
			opacity: 0.55;
		}
	}
	.nav-item:hover {
		color: var(--phosphor);
		background: rgba(124, 243, 225, 0.06);
	}
	.nav-item.active {
		color: #03110e;
		background: var(--phosphor);
		border-right-color: var(--phosphor);
		text-shadow: none;
	}
	.nav-item.active .key {
		color: #03110e;
	}
	.nav-item .key {
		color: var(--text-faint);
		font-size: 9px;
		letter-spacing: 0.04em;
	}
	.nav-item.active .key {
		opacity: 0.65;
	}
	.nav-alert {
		color: var(--signal-red);
		border: 1px solid currentColor;
		font-size: 8px;
		line-height: 11px;
		padding: 0 3px;
	}
	@media (max-width: 900px) {
		.nav-item {
			padding: 0 11px;
			font-size: 9px;
		}
		.reset-run {
			padding: 0 9px;
			font-size: 7px;
		}
	}
	@media (max-width: 520px) {
		.nav-item,
		.nav-item.side {
			gap: 0;
			padding: 0 8px;
			font-size: 8px;
		}
		.nav-item .key {
			display: none;
		}
		.reset-run {
			padding: 0 7px;
			font-size: 7px;
		}
		.lang-switch {
			padding: 0 1px;
			gap: 1px;
		}
		.lang-switch button {
			font-size: 7px;
			padding: 1px 2px;
		}
		.reset-icon {
			font-size: 12px;
		}
	}
</style>
