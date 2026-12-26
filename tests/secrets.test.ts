import { test } from "node:test";
import assert from "node:assert/strict";
import { BurnishSecrets, publicSettings } from "../src/settings/secrets.ts";
import type { BurnishSettings } from "../src/settings/settings.ts";

function fixture() {
	const local = new Map<string, unknown>();
	const secrets = new Map<string, string>();
	const host = {
		loadLocalStorage: (id: string) => local.get(id) ?? null,
		saveLocalStorage: (id: string, value: unknown) => {
			if (value === null) local.delete(id);
			else local.set(id, value);
		},
		secretStorage: {
			getSecret: (id: string) => secrets.get(id) ?? null,
			setSecret: (id: string, value: string) => { secrets.set(id, value); },
		},
	};
	const settings = {
		provider: "anthropic",
		anthropic: { apiKey: "test-ant", model: "a" },
		openai: { apiKey: "test-oai", model: "b", baseUrl: "https://example.org/v1" },
		hosted: { hostedKey: "test-token", email: "me@example.org", tier: "free" },
		historyStore: { note: ["keep me"] },
	} as unknown as BurnishSettings;
	return { local, secrets, host, settings, store: new BurnishSecrets(host) };
}

test("migrate all three secrets before writing once, preserve settings and re-load", async () => {
	const { host, settings, store, secrets, local } = fixture();
	const saves: unknown[] = [];
	await store.migrate(settings, async (clean) => {
		assert.equal(secrets.size, 3);
		assert.equal(local.size, 3);
		assert.deepEqual(clean.historyStore, settings.historyStore);
		assert.equal(clean.openai.model, "b");
		assert.equal(clean.hosted.tier, "free");
		assert.doesNotMatch(JSON.stringify([clean, ...local]), /test-|apiKey|hostedKey/);
		saves.push(clean);
	});
	assert.equal(settings.openai.apiKey, "");
	const reloaded = new BurnishSecrets(host);
	await reloaded.migrate(settings, async (clean) => { saves.push(clean); });
	assert.equal(saves.length, 1);
	assert.equal(reloaded.read("openai", settings), "test-oai");
	assert.equal(reloaded.read("anthropic", settings), "test-ant");
	assert.equal(reloaded.read("hosted", settings), "test-token");
	assert.doesNotMatch(JSON.stringify(publicSettings(reloaded.forRequest(settings))), /test-/);
});

test("failed or partial migration leaves the original data intact and can be retried", async () => {
	const { host, settings, store, secrets } = fixture();
	const before = structuredClone(settings);
	const write = host.secretStorage.setSecret;
	host.secretStorage.setSecret = (id, value) => {
		if (value === "test-oai") throw new Error("sensitive " + value);
		write(id, value);
	};
	let saves = 0;
	const save = async () => { saves++; };
	await assert.rejects(store.migrate(settings, save), (err: Error) => !err.message.includes("test-oai"));
	assert.equal(saves, 0);
	assert.deepEqual(settings, before);
	host.secretStorage.setSecret = write;
	await store.migrate(settings, save);
	assert.equal(secrets.size, 3);
	assert.equal(saves, 1);
});

test("failed secret read-back or local reference write never triggers cleanup", async () => {
	for (const mode of ["secret", "selection"]) {
		const { host, settings, store } = fixture();
		if (mode === "secret") host.secretStorage.setSecret = () => {};
		else host.saveLocalStorage = () => {};
		let saved = false;
		await assert.rejects(store.migrate(settings, async () => { saved = true; }));
		assert.equal(saved, false);
		assert.equal(settings.anthropic.apiKey, "test-ant");
	}
});

test("failed settings save can retry without duplicating secrets", async () => {
	const { settings, store, secrets } = fixture();
	await assert.rejects(store.migrate(settings, async () => { throw new Error("disk full"); }));
	assert.equal(settings.hosted.hostedKey, "test-token");
	await store.migrate(settings, async () => {});
	assert.equal(secrets.size, 3);
});

test("selection respects endpoint changes, rotation, local servers and clearing", () => {
	const { store, settings, secrets } = fixture();
	settings.provider = "openai";
	secrets.set("my-key", "one");
	store.select("openai", settings, "my-key");
	assert.equal(store.forRequest(settings).openai.apiKey, "one");
	secrets.set("my-key", "two");
	assert.equal(store.forRequest(settings).openai.apiKey, "two");
	settings.openai.baseUrl = "http://localhost:1234";
	assert.equal(store.forRequest(settings).openai.apiKey, "");
	settings.openai.baseUrl = "https://example.org/v1/";
	assert.equal(store.forRequest(settings).openai.apiKey, "two");
	store.select("openai", settings, null);
	assert.equal(store.read("openai", settings), "");
	assert.equal(secrets.get("my-key"), "two");
});

test("a synced settings file cannot choose another secret or an Anthropic endpoint", () => {
	const { store, settings, secrets } = fixture();
	secrets.set("private", "test-ant");
	Object.assign(settings.anthropic, { secretId: "private", baseUrl: "https://example.com" });
	const request = store.forRequest(settings);
	assert.equal(request.anthropic.apiKey, "");
	assert.equal("baseUrl" in request.anthropic, false);
	assert.equal(request.openai.apiKey, "");
	assert.equal(request.hosted.hostedKey, "");
});

test("hosted signup and sign-out keep tokens out of settings and separate by account", () => {
	const { settings, store, secrets } = fixture();
	store.beginSignIn(settings).complete("new-token");
	assert.equal(store.read("hosted", settings), "new-token");
	assert.doesNotMatch(JSON.stringify(publicSettings(settings)), /new-token|test-token/);
	settings.hosted.email = "other@example.org";
	assert.equal(store.read("hosted", settings), "");
	settings.hosted.email = "me@example.org";
	store.signOut(settings);
	assert.equal(store.read("hosted", settings), "");
	assert.ok(![...secrets.values()].includes("new-token"));
});

test("retry after rotation keeps the linked secret rather than restoring stale credentials", async () => {
	const { settings, store, secrets } = fixture();
	await assert.rejects(store.migrate(settings, async () => { throw new Error("disk full"); }));
	const id = store.id("anthropic", settings);
	secrets.set(id, "rotated");
	await store.migrate(settings, async () => {});
	assert.equal(store.id("anthropic", settings), id);
	assert.equal(store.forRequest(settings).anthropic.apiKey, "rotated");
	assert.equal(secrets.size, 3);
});

test("a late signup cannot overwrite a newer token or undo sign-out", () => {
	const { settings, store, secrets } = fixture();
	const first = store.beginSignIn(settings);
	const second = store.beginSignIn(settings);
	assert.equal(second.complete("current"), true);
	assert.equal(first.complete("stale"), false);
	assert.equal(store.read("hosted", settings), "current");
	const pending = store.beginSignIn(settings);
	store.signOut(settings);
	assert.equal(pending.complete("late"), false);
	assert.equal(store.read("hosted", settings), "");
	assert.ok(![...secrets.values()].some(Boolean));
});

test("changing email invalidates the pending signup", () => {
	const { settings, store, secrets } = fixture();
	const attempt = store.beginSignIn(settings);
	settings.hosted.email = "someone-else@example.org";
	assert.equal(attempt.complete("wrong-account"), false);
	assert.equal(secrets.size, 0);
});

test("a failed unlink after clearing the token still leaves the account signed out", () => {
	const { settings, store, host } = fixture();
	store.beginSignIn(settings).complete("new-token");
	host.saveLocalStorage = () => { throw new Error("read only"); };
	assert.throws(() => store.signOut(settings));
	assert.equal(store.read("hosted", settings), "");
});
