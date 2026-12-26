import type { App } from "obsidian";
import type { BurnishSettings, ProviderId } from "./settings";

type SecretHost = Pick<App, "loadLocalStorage" | "saveLocalStorage"> & {
	secretStorage: Pick<App["secretStorage"], "getSecret" | "setSecret">;
};

type Byok = "anthropic" | "openai";
const providers = ["anthropic", "openai", "hosted"] as const;
const failure = "Burnish could not verify secret storage. Check Obsidian settings and reload Burnish.";

/** Never pass credentials to saveData, even if a caller supplies runtime settings. */
export function publicSettings(s: BurnishSettings) {
	const { apiKey: _a, ...anthropic } = s.anthropic;
	const { apiKey: _o, ...openai } = s.openai;
	const { hostedKey: _h, ...hosted } = s.hosted;
	return { ...s, anthropic, openai, hosted };
}

/**
 * Only the selection lives in vault-specific local storage. A synced data.json must
 * never be able to select another plugin's secret or redirect a key to a new URL.
 */
export class BurnishSecrets {
	private readonly app: SecretHost;
	private authGeneration = 0;

	constructor(app: SecretHost) {
		this.app = app;
	}

	private slot(provider: ProviderId, s: BurnishSettings): string {
		if (provider === "openai") return "burnish:openai:" + s.openai.baseUrl.trim().replace(/\/+$/, "");
		if (provider === "hosted") return "burnish:hosted:" + s.hosted.email.trim().toLowerCase();
		return "burnish:anthropic";
	}

	id(provider: ProviderId, s: BurnishSettings): string {
		const id: unknown = this.app.loadLocalStorage(this.slot(provider, s));
		return typeof id === "string" ? id : "";
	}

	private link(provider: ProviderId, s: BurnishSettings, id: string | null) {
		this.app.saveLocalStorage(this.slot(provider, s), id || null);
		if (this.id(provider, s) !== (id || "")) throw new Error(failure);
	}

	select(provider: Byok, s: BurnishSettings, id: string | null) {
		this.link(provider, s, id);
	}

	read(provider: ProviderId, s: BurnishSettings): string {
		const id = this.id(provider, s);
		return id ? this.app.secretStorage.getSecret(id) ?? "" : "";
	}

	private store(provider: ProviderId, s: BurnishSettings, value: string) {
		if (!value) throw new Error(failure);
		const store = this.app.secretStorage;
		if (this.read(provider, s) === value) return;
		// Do not overwrite an existing selection, which another plugin may share.
		const suffix = Array.from(crypto.getRandomValues(new Uint8Array(12)),
			(b) => b.toString(16).padStart(2, "0")).join("");
		const id = "burnish-" + provider + "-" + suffix;
		if (store.getSecret(id) != null) throw new Error(failure);
		store.setSecret(id, value);
		if (store.getSecret(id) !== value) throw new Error(failure);
		this.link(provider, s, id);
	}

	/** Only the most recent signup for the current account may install a token. */
	beginSignIn(s: BurnishSettings) {
		const generation = ++this.authGeneration;
		const email = s.hosted.email.trim();
		const current = () => generation === this.authGeneration && s.hosted.email.trim() === email;
		return {
			current,
			complete: (token: string) => {
				if (!current()) return false;
				this.store("hosted", s, token);
				return true;
			},
		};
	}

	signOut(s: BurnishSettings) {
		this.authGeneration++;
		const id = this.id("hosted", s);
		if (/^burnish-hosted-[a-f0-9]{24}$/.test(id)) {
			this.app.secretStorage.setSecret(id, "");
			if (this.app.secretStorage.getSecret(id)) throw new Error(failure);
		}
		this.link("hosted", s, null);
	}

	/** Abort initialisation on failure. Do not overwrite the only copy of an old key. */
	async migrate(s: BurnishSettings, save: (data: ReturnType<typeof publicSettings>) => Promise<void>) {
		const legacy = { anthropic: s.anthropic.apiKey, openai: s.openai.apiKey, hosted: s.hosted.hostedKey };
		if (!Object.values(legacy).some(Boolean)) return;
		try {
			for (const provider of providers) {
				const value = legacy[provider];
				// A previous attempt may already have linked a secret. It can have
				// been rotated since then, so the local selection takes precedence.
				if (value && !this.read(provider, s)) this.store(provider, s, value);
			}
			await save(publicSettings(s));
			s.anthropic.apiKey = s.openai.apiKey = s.hosted.hostedKey = "";
		} catch {
			throw new Error(failure);
		}
	}

	/** Resolve the active key at request time so changing a secret takes effect immediately. */
	forRequest(s: BurnishSettings): BurnishSettings {
		const key = this.read(s.provider, s);
		return {
			...s,
			anthropic: { model: s.anthropic.model, apiKey: s.provider === "anthropic" ? key : "" },
			openai: { ...s.openai, apiKey: s.provider === "openai" ? key : "" },
			hosted: { ...s.hosted, hostedKey: s.provider === "hosted" ? key : "" },
		};
	}
}
