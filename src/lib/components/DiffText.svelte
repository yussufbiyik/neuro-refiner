<script lang="ts">
	import { diffWords } from 'diff';

	interface Props {
		baseline: string;
		edited: string;
		side: 'baseline' | 'edited';
		highlight?: boolean;
	}
	let { baseline, edited, side, highlight = true }: Props = $props();

	type Piece = { text: string; kind: 'same' | 'added' | 'removed' };

	const pieces = $derived.by((): Piece[] => {
		if (!highlight) return [{ text: side === 'baseline' ? baseline : edited, kind: 'same' }];
		const diff = diffWords(baseline, edited);
		const out: Piece[] = [];
		for (const part of diff) {
			if (side === 'baseline' && part.added) continue;
			if (side === 'edited' && part.removed) continue;
			const kind: Piece['kind'] = part.added ? 'added' : part.removed ? 'removed' : 'same';
			const text = part.value;
			if (!text) continue;
			const previous = out[out.length - 1];
			if (previous && previous.kind === kind) previous.text += text;
			else out.push({ text, kind });
		}
		return out;
	});
</script>

{#each pieces as piece}
	{#if piece.kind === 'same'}
		<span>{piece.text}</span>
	{:else if piece.kind === 'added'}
		<mark class="added">{piece.text}</mark>
	{:else}
		<mark class="removed">{piece.text}</mark>
	{/if}
{/each}

<style>
	.added {
		background: rgba(124, 243, 225, 0.16);
		color: #d4fff8;
		border-bottom: 1px solid var(--phosphor-mid);
		padding: 0 1px;
	}
	.removed {
		background: rgba(242, 123, 118, 0.055);
		color: var(--text-dim);
		border-bottom: 1px dotted rgba(242, 123, 118, 0.5);
		padding: 0 1px;
	}
</style>
