<script lang="ts">
	import { MODEL_SPEC } from '#lib/core/constants';
	import { recipeDesignation } from '#lib/core/designation';
	import { app } from '#lib/state/app.svelte';
	import { model } from '#lib/state/model.svelte';
	import { recipe } from '#lib/state/recipe.svelte';
	import { chat } from '#lib/state/chat.svelte';
	import { benchmark } from '#lib/state/benchmark.svelte';
	import { i18n } from '#lib/i18n/i18n.svelte';
	import LemonMark from './LemonMark.svelte';

	const designation = $derived(
		recipeDesignation({
			name: recipe.name,
			filed: recipe.counts.filed,
			dread: recipe.counts.dread,
			woe: recipe.counts.woe,
			malice: recipe.counts.malice,
			frolic: recipe.counts.frolic,
			bins: recipe.bins,
			intensity: recipe.intensity
		})
	);

	const runtimeLabel = $derived.by(() => {
		if (model.status === 'ready') return i18n.t('LOCAL / WEBGPU');
		if (model.status === 'downloading') return i18n.t('DOWNLOAD {value}%', { value: Math.round(model.progressRatio * 100) });
		if (model.status === 'initializing') return i18n.t('MOUNTING...');
		if (model.status === 'unsupported') return i18n.t('NO WEBGPU');
		if (model.status === 'error') return i18n.t('RUNTIME FAULT');
		if (model.status === 'cached') return i18n.t('CACHE / STANDBY');
		return i18n.t('OFFLINE');
	});

	const statusTone = $derived(
		model.status === 'ready'
			? 'ready'
			: model.status === 'error' || model.status === 'unsupported'
				? 'fault'
				: model.status === 'downloading' || model.status === 'initializing' || model.status === 'checking'
					? 'busy'
					: 'idle'
	);

	const recipeState = $derived(recipe.isEmpty ? 'EMPTY' : 'ACTIVE');
	const inferencing = $derived(chat.streaming || benchmark.running);</script>

<header class="masthead">
	<div class="brand-block">
		<h1 class="brand-title display glow">NEURO<br />REFINER</h1>
	</div>

	<button
		class="status-stack"
		type="button"
		onclick={() => app.openOverlay('model')}
		aria-label={i18n.t('Open local model system panel')}
		title={i18n.t('Open local model system')}
	>
		<span class="status-row">
			<span class="status-key">{i18n.t('MODEL')}</span>
			<span class="status-val">{MODEL_SPEC.displayName.replace('-INSTRUCT', '')}</span>
			<span class="status-mark" class:online={model.isReady}></span>
		</span>
		<span class="status-row">
			<span class="status-key">{i18n.t('RUNTIME')}</span>
			<span class="status-val" class:amber-text={statusTone === 'fault'}>{runtimeLabel}</span>
			<span class="status-corner">↗</span>
		</span>
		<span class="status-row">
			<span class="status-key">{i18n.t('RECIPE')}</span>
			<span class="status-val">{designation}</span>
			<span class="status-recipe" class:active={recipeState === 'ACTIVE'} class:inferencing>{i18n.t(recipeState)}</span>
		</span>
	</button>

	<div class="brand-mark">
		<LemonMark />
		<div class="mark-sub">{i18n.t('LOCAL DIVISION / PRIVATE SYSTEMS')}</div>
	</div>
</header>

<style>
	.masthead {
		flex: 0 0 auto;
		display: grid;
		grid-template-columns: minmax(300px, 1fr) minmax(330px, 480px) auto;
		align-items: center;
		gap: 20px;
		min-height: var(--masthead-h);
		padding: 2px 0 8px;
		border-bottom: 1px solid var(--line);
	}

	.brand-block {
		min-width: 0;
	}
	.brand-title {
		margin: 0;
		color: var(--phosphor);
		font-size: clamp(25px, 2.35vw, 38px);
		line-height: 0.94;
		letter-spacing: 0.025em;
		font-weight: 600;
	}

	.status-stack {
		display: flex;
		flex-direction: column;
		width: 100%;
		border: 1px solid var(--line);
		text-align: left;
		background: rgba(3, 10, 8, 0.5);
		transition: border-color 120ms linear;
	}
	.status-stack:hover {
		border-color: var(--line-strong);
	}
	.status-stack:hover .status-corner {
		color: var(--phosphor);
	}
	.status-row {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 21px;
		padding: 2px 7px;
		border-bottom: 1px solid var(--line-faint);
		font-size: 9px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		white-space: nowrap;
	}
	.status-row:last-child {
		border-bottom: 0;
	}
	.status-key {
		color: var(--text-faint);
		width: 50px;
		flex: 0 0 auto;
	}
	.status-val {
		color: var(--text);
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.status-mark {
		margin-left: auto;
		width: 6px;
		height: 10px;
		border: 1px solid var(--phosphor-faint);
	}
	.status-mark.online {
		background: var(--signal-green);
		border-color: var(--signal-green);
		box-shadow: 0 0 7px rgba(155, 246, 180, 0.5);
	}
	.status-corner {
		margin-left: auto;
		color: var(--text-faint);
		font-size: 10px;
	}
	.status-recipe {
		margin-left: auto;
		border: 1px solid var(--line);
		padding: 0 5px;
		color: var(--text-faint);
		font-size: 8px;
		line-height: 14px;
	}
	.status-recipe.active {
		color: var(--signal-green);
		border-color: rgba(155, 246, 180, 0.35);
	}
	.status-recipe.inferencing {
		animation: blink 1.2s steps(2, end) infinite;
	}
	@keyframes blink {
		50% {
			opacity: 0.25;
		}
	}
	.amber-text {
		color: var(--signal-amber);
	}
	.brand-mark {
		justify-self: end;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		color: var(--phosphor);
	}
	.mark-sub {
		font-size: 7px;
		letter-spacing: 0.12em;
		color: var(--text-faint);
		white-space: nowrap;
		text-align: center;
	}

	@media (max-width: 1300px) {
		.masthead {
			grid-template-columns: minmax(280px, 1fr) minmax(300px, 0.9fr) auto;
			gap: 14px;
		}
		.mark-sub {
			display: none;
		}
	}

	@media (max-width: 1050px) {
		.masthead {
			grid-template-columns: minmax(240px, 1fr) minmax(280px, 0.95fr) auto;
		}
	}

	@media (max-width: 780px) {
		.masthead {
			grid-template-columns: 1fr auto;
			gap: 10px;
			padding-bottom: 6px;
		}
		.status-stack {
			display: none;
		}
		.brand-title {
			font-size: 23px;
		}
		.brand-mark {
			display: none;
		}
	}

	@media (max-height: 820px) {
		.brand-title {
			font-size: clamp(22px, 2.2vw, 29px);
		}
		.status-row {
			min-height: 19px;
			padding: 1px 7px;
		}
		.masthead {
			padding-bottom: 5px;
		}
	}
</style>

