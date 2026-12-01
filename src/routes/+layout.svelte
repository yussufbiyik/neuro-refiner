<script lang="ts">
	import '../app.css';
	import { onMount, type Snippet } from 'svelte';
	import { app } from '#lib/state/app.svelte';
	import { recipe } from '#lib/state/recipe.svelte';
	import { model } from '#lib/state/model.svelte';
	import Header from '#lib/components/Header.svelte';
	import NavBar from '#lib/components/NavBar.svelte';
	import StatusFooter from '#lib/components/StatusFooter.svelte';
	import CrtOverlay from '#lib/components/CrtOverlay.svelte';
	import Cursor from '#lib/components/Cursor.svelte';
	import BootOverlay from '#lib/overlays/BootOverlay.svelte';
	import ModelPanel from '#lib/overlays/ModelPanel.svelte';
	import RecipesPanel from '#lib/overlays/RecipesPanel.svelte';
	import { vibe } from '#lib/state/vibe.svelte';
	import { i18n } from '#lib/i18n/i18n.svelte';

	let { children }: { children: Snippet } = $props();

	$effect(() => {
		if (model.isReady) void vibe.ensure();
	});

	function readSharedRecipe(): string | null {
		if (typeof window === 'undefined') return null;
		const hash = window.location.hash;
		const match = hash.match(/(?:#|&)(?:nr|gnr|recipe)=([^&]+)/);
		if (!match) return null;
		try {
			return decodeURIComponent(match[1]);
		} catch {
			return match[1];
		}
	}

	function isTypingTarget(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) return false;
		return (
			target.tagName === 'INPUT' ||
			target.tagName === 'TEXTAREA' ||
			target.tagName === 'SELECT' ||
			target.isContentEditable
		);
	}

	function handleKeydown(event: KeyboardEvent) {
		const overlayOpen = !!app.overlay;
		if (event.key === 'Escape' && overlayOpen) {
			app.closeOverlay();
			return;
		}
		if (overlayOpen || event.altKey || event.ctrlKey || event.metaKey) return;
		if (isTypingTarget(event.target)) return;
		if (event.key === '1') {
			event.preventDefault();
			app.navigate('refine');
		} else if (event.key === '2') {
			event.preventDefault();
			app.navigate('chat');
		} else if (event.key === '3') {
			event.preventDefault();
			app.navigate('benchmark');
		}
	}

	onMount(() => {
		i18n.init();
		app.init();
		void recipe.hydrate();
		void model.bootstrap();
		window.addEventListener('keydown', handleKeydown);
		const shared = readSharedRecipe();
		if (shared) {
			app.sharedRecipeCode = shared;
			setTimeout(() => {
				if (!app.overlay) app.openOverlay('recipes');
				app.notify(i18n.t('SHARED RECIPE DETECTED — REVIEW AND IMPORT'), 'info');
			}, 1200);
		}
		const persist = () => recipe.flushAutosave();
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') recipe.flushAutosave();
		};
		window.addEventListener('pagehide', persist);
		window.addEventListener('beforeunload', persist);
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			window.removeEventListener('keydown', handleKeydown);
			window.removeEventListener('pagehide', persist);
			window.removeEventListener('beforeunload', persist);
			document.removeEventListener('visibilitychange', onVisibility);
			recipe.flushAutosave();
		};
	});
</script>

<div class="workstation">
	<div class="shell-content" inert={app.overlay !== null}>
		<Header />
		<NavBar />
		<main class="screen-host" id="main-content">
			{@render children()}
		</main>
		<StatusFooter />
	</div>
	<CrtOverlay />
	<Cursor />

	{#if app.overlay === 'boot'}
		<BootOverlay />
	{:else if app.overlay === 'model'}
		<ModelPanel />
	{:else if app.overlay === 'recipes'}
		<RecipesPanel />
	{/if}
</div>
