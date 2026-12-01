import type { ScreenId } from '#lib/core/constants';

export type OverlayId = 'boot' | 'model' | 'recipes' | null;
export type ToastTone = 'ok' | 'warn' | 'error' | 'info';

export interface Toast {
	id: number;
	message: string;
	tone: ToastTone;
}

const VALID_SCREENS: ScreenId[] = ['refine', 'chat', 'benchmark'];

class AppShell {
	screen = $state<ScreenId>('refine');
	overlay = $state<OverlayId>(null);
	toast = $state<Toast | null>(null);
	clock = $state('');
	dateStamp = $state('');
	sharedRecipeCode = $state<string | null>(null);
	runEpoch = $state(0);
	private toastTimer: ReturnType<typeof setTimeout> | null = null;
	private toastId = 0;

	init() {
		this.syncFromHash();
		if (typeof window !== 'undefined') {
			window.addEventListener('hashchange', () => this.syncFromHash());
		}
		this.tick();
		setInterval(() => this.tick(), 1000);
	}

	private tick() {
		const now = new Date();
		this.clock = now.toLocaleTimeString('en-GB', { hour12: false });
		this.dateStamp = now.toISOString().slice(0, 10);
	}

	private syncFromHash() {
		if (typeof window === 'undefined') return;
		const hash = window.location.hash.replace(/^#\/?/, '').split(/[?&=]/)[0];
		if (VALID_SCREENS.includes(hash as ScreenId)) {
			this.screen = hash as ScreenId;
		}
	}

	navigate(screen: ScreenId, push = true) {
		if (this.screen === screen) return;
		this.screen = screen;
		if (typeof window !== 'undefined' && push) {
			window.location.hash = `/${screen}`;
		}
	}

	openOverlay(id: Exclude<OverlayId, null>) {
		this.overlay = id;
	}

	closeOverlay() {
		this.overlay = null;
	}

	notify(message: string, tone: ToastTone = 'ok') {
		if (this.toastTimer) clearTimeout(this.toastTimer);
		this.toast = { id: ++this.toastId, message, tone };
		this.toastTimer = setTimeout(() => {
			this.toast = null;
			this.toastTimer = null;
		}, 3600);
	}

	dismissToast() {
		if (this.toastTimer) clearTimeout(this.toastTimer);
		this.toast = null;
	}
}

export const app = new AppShell();
