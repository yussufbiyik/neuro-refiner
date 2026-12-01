/**
 * Byte-level BPE tokenizer compatible with the SmolLM2 GPT-2 style vocabulary.
 *
 * The vocabulary is read from the GGUF header (no remote tokenizer download),
 * which keeps the workstation self-contained and cacheable offline.
 */

const GPT2_PATTERN =
	/'(?:s|t|re|ve|m|ll|d)| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;

function buildByteMap(): { encoder: string[]; decoder: Map<string, number> } {
	const bs: number[] = [];
	for (let b = 33; b <= 126; b++) bs.push(b);
	for (let b = 161; b <= 172; b++) bs.push(b);
	for (let b = 174; b <= 255; b++) bs.push(b);
	const cs: number[] = bs.slice();
	let n = 0;
	for (let b = 0; b < 256; b++) {
		if (!bs.includes(b)) {
			bs.push(b);
			cs.push(256 + n);
			n++;
		}
	}
	const encoder = new Array<string>(256);
	const decoder = new Map<string, number>();
	for (let i = 0; i < bs.length; i++) {
		const ch = String.fromCodePoint(cs[i]);
		encoder[bs[i]] = ch;
		decoder.set(ch, bs[i]);
	}
	return { encoder, decoder };
}

const BYTE_MAP = buildByteMap();
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });
const specialEscape = /[.*+?^${}()|[\]\\]/g;

export interface GgufTokenizerPayload {
	tokens: string[];
	merges: string[];
	tokenTypes?: number[];
	bosTokenId?: number;
	eosTokenId?: number;
	chatTemplate?: string;
}

export interface TokenizeOptions {
	allowSpecial?: boolean;
}

export class SmolTokenizer {
	readonly vocabSize: number;
	readonly bosTokenId: number;
	readonly eosTokenId: number;
	readonly chatTemplate: string;
	readonly specials: { text: string; id: number }[];

	private readonly tokenToId = new Map<string, number>();
	private readonly idToToken: string[];
	private readonly specialIds: Set<number>;
	private readonly mergeRanks = new Map<string, number>();
	private readonly pieceCache = new Map<string, number[]>();
	private readonly tokenBytesCache = new Map<number, Uint8Array>();
	private readonly specialRegex: RegExp | null;

	constructor(payload: GgufTokenizerPayload) {
		this.vocabSize = payload.tokens.length;
		this.idToToken = payload.tokens;
		this.bosTokenId = payload.bosTokenId ?? 1;
		this.eosTokenId = payload.eosTokenId ?? 2;
		this.chatTemplate = payload.chatTemplate ?? '';
		this.specialIds = new Set<number>();

		for (let i = 0; i < payload.tokens.length; i++) {
			this.tokenToId.set(payload.tokens[i], i);
			if ((payload.tokenTypes?.[i] ?? 1) === 3) this.specialIds.add(i);
		}
		// Known role delimiters are always treated as structural tokens.
		for (let i = 0; i < Math.min(17, payload.tokens.length); i++) {
			if (payload.tokens[i].startsWith('<|') && payload.tokens[i].endsWith('|>')) this.specialIds.add(i);
		}

		this.specials = [...this.specialIds]
			.map((id) => ({ id, text: payload.tokens[id] }))
			.sort((a, b) => b.text.length - a.text.length);

		for (let rank = 0; rank < payload.merges.length; rank++) {
			const merge = payload.merges[rank];
			const sep = merge.indexOf(' ');
			if (sep < 0) continue;
			this.mergeRanks.set(merge.slice(0, sep) + '\u0000' + merge.slice(sep + 1), rank);
		}

		if (this.specials.length) {
			this.specialRegex = new RegExp(
				this.specials.map((s) => s.text.replace(specialEscape, '\\$&')).join('|'),
				'g'
			);
		} else {
			this.specialRegex = null;
		}
	}

	encode(text: string, options: TokenizeOptions = {}): number[] {
		if (!text) return [];
		const allowSpecial = options.allowSpecial !== false;
		if (!allowSpecial || !this.specialRegex) return this.encodePlain(text);

		const ids: number[] = [];
		let cursor = 0;
		this.specialRegex.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = this.specialRegex.exec(text))) {
			if (match.index > cursor) ids.push(...this.encodePlain(text.slice(cursor, match.index)));
			const special = this.specials.find((s) => s.text === match![0]);
			if (special) ids.push(special.id);
			cursor = match.index + match[0].length;
		}
		if (cursor < text.length) ids.push(...this.encodePlain(text.slice(cursor)));
		return ids;
	}

	encodePlain(text: string): number[] {
		if (!text) return [];
		const segments: string[] = [];
		let buffer = '';
		for (const ch of text) {
			if (/\p{N}/u.test(ch)) {
				if (buffer) {
					segments.push(buffer);
					buffer = '';
				}
				segments.push(ch);
			} else {
				buffer += ch;
			}
		}
		if (buffer) segments.push(buffer);

		const ids: number[] = [];
		for (const segment of segments) {
			if (!segment) continue;
			// Numeric segments are single unicode code points already.
			if ([...segment].length === 1 && /\p{N}/u.test(segment)) {
				ids.push(...this.encodePreToken(segment));
				continue;
			}
			const re = new RegExp(GPT2_PATTERN.source, 'gu');
			let match: RegExpExecArray | null;
			let consumed = 0;
			while ((match = re.exec(segment))) {
				if (match.index > consumed) ids.push(...this.encodePreToken(segment.slice(consumed, match.index)));
				ids.push(...this.encodePreToken(match[0]));
				consumed = match.index + match[0].length;
			}
			if (consumed < segment.length) ids.push(...this.encodePreToken(segment.slice(consumed)));
		}
		return ids;
	}

	private encodePreToken(piece: string): number[] {
		const cached = this.pieceCache.get(piece);
		if (cached) return cached;
		if (this.pieceCache.size > 4096) this.pieceCache.clear();

		const bytes = textEncoder.encode(piece);
		let encoded = '';
		for (const b of bytes) encoded += BYTE_MAP.encoder[b];

		let symbols = [...encoded];
		while (symbols.length > 1) {
			let bestRank = Infinity;
			let bestIndex = -1;
			for (let i = 0; i < symbols.length - 1; i++) {
				const rank = this.mergeRanks.get(symbols[i] + '\u0000' + symbols[i + 1]);
				if (rank !== undefined && rank < bestRank) {
					bestRank = rank;
					bestIndex = i;
				}
			}
			if (bestIndex < 0) break;
			const merged = symbols[bestIndex] + symbols[bestIndex + 1];
			const next: string[] = [];
			for (let i = 0; i < symbols.length; i++) {
				if (i === bestIndex) {
					next.push(merged);
					i++;
				} else {
					next.push(symbols[i]);
				}
			}
			symbols = next;
		}

		const token = symbols.join('');
		const id = this.tokenToId.get(token);
		if (id === undefined) {
			// Fallback for malformed vocabularies: encode byte glyphs individually.
			const fallback: number[] = [];
			for (const symbol of symbols) {
				const symbolId = this.tokenToId.get(symbol);
				if (symbolId === undefined) throw new Error(`Tokenizer vocabulary is missing symbol ${symbol}`);
				fallback.push(symbolId);
			}
			this.pieceCache.set(piece, fallback);
			return fallback;
		}
		const result = [id];
		this.pieceCache.set(piece, result);
		return result;
	}

	decode(ids: number[], options: { skipSpecial?: boolean } = {}): string {
		const chunks: Uint8Array[] = [];
		let total = 0;
		for (const id of ids) {
			if (options.skipSpecial && this.specialIds.has(id)) continue;
			const bytes = this.bytesForToken(id);
			chunks.push(bytes);
			total += bytes.length;
		}
		const all = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) {
			all.set(chunk, offset);
			offset += chunk.length;
		}
		return textDecoder.decode(all);
	}

	decodeToken(id: number): string {
		return textDecoder.decode(this.bytesForToken(id));
	}

	bytesForToken(id: number): Uint8Array {
		const cached = this.tokenBytesCache.get(id);
		if (cached) return cached;
		const token = this.idToToken[id];
		if (token === undefined) return new Uint8Array();
		const bytes: number[] = [];
		if (this.specialIds.has(id)) {
			bytes.push(...textEncoder.encode(token));
		} else {
			for (const ch of token) {
				const b = BYTE_MAP.decoder.get(ch);
				if (b === undefined) {
					// This should be unreachable for GPT-2 style vocabularies.
					bytes.push(...textEncoder.encode(ch));
				} else {
					bytes.push(b);
				}
			}
		}
		const result = new Uint8Array(bytes);
		this.tokenBytesCache.set(id, result);
		return result;
	}

	isSpecial(id: number): boolean {
		return this.specialIds.has(id);
	}

	tokenText(id: number): string {
		return this.idToToken[id] ?? '';
	}

	/**
	 * Encodes a conversations array using the model's ChatML template. Special
	 * delimiters are emitted by id rather than round-tripped through the BPE.
	 */
	encodeChat(
		messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
		options: { addGenerationPrompt?: boolean } = {}
	): number[] {
		const ids: number[] = [];
		const addPrompt = options.addGenerationPrompt !== false;
		for (const message of messages) {
			ids.push(1);
			ids.push(...this.encodePlain(`${message.role}\n`));
			ids.push(...this.encodePlain(message.content));
			ids.push(2);
			ids.push(...this.encodePlain('\n'));
		}
		if (addPrompt) {
			ids.push(1);
			ids.push(...this.encodePlain('assistant\n'));
		}
		return ids;
	}
}

/** Incremental UTF-8 safe decoder used while streaming generated tokens. */
export class TokenStreamDecoder {
	private decoder = new TextDecoder('utf-8', { fatal: false });
	private skipNextNewlineAfterSpecial = false;

	constructor(private tokenizer: SmolTokenizer) {}

	push(id: number): string {
		if (this.tokenizer.isSpecial(id)) return '';
		const text = this.tokenizer.tokenText(id);
		if (text === '<|im_end|>') return '';
		const out = this.decoder.decode(this.tokenizer.bytesForToken(id), { stream: true });
		if (this.skipNextNewlineAfterSpecial) {
			this.skipNextNewlineAfterSpecial = false;
		}
		return out;
	}

	finish(): string {
		return this.decoder.decode();
	}
}
