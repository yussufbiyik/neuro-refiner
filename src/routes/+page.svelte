<script lang="ts">
	import { app } from '#lib/state/app.svelte';
	import RefineScreen from '#lib/screens/RefineScreen.svelte';
	import ChatScreen from '#lib/screens/ChatScreen.svelte';
	import BenchmarkScreen from '#lib/screens/BenchmarkScreen.svelte';
</script>

{#if app.screen === 'refine'}
	<RefineScreen />
{:else if app.screen === 'chat'}
	<ChatScreen />
{:else}
	<BenchmarkScreen />
{/if}
