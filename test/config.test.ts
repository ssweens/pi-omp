import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import { globalConfigPath, loadConfig, saveConfig } from "../src/config";

const TMP = path.join(os.tmpdir(), `pi-omp-config-test-${process.pid}`);
const realAgentDir = process.env.PI_CODING_AGENT_DIR;

// Every test gets its own agent dir: a save with no project file writes the global file, never the real one.
// Refuse outright if the global path does not resolve into it.
let home = "";
beforeEach(async () => {
	home = await fs.mkdtemp(path.join(os.tmpdir(), "pi-omp-agent-"));
	process.env.PI_CODING_AGENT_DIR = home;
	if (path.dirname(globalConfigPath()) !== home) throw new Error(`refusing to run: global config resolves to ${globalConfigPath()}`);
});
afterEach(async () => {
	if (realAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = realAgentDir;
	await fs.rm(home, { recursive: true, force: true });
});
afterAll(async () => {
	await fs.rm(TMP, { recursive: true, force: true });
});

describe("config persistence", () => {
	test("role bindings survive a save → reload round trip", async () => {
		const cwd = path.join(TMP, "proj");
		await fs.mkdir(path.join(cwd, ".pi"), { recursive: true });

		const cfg = await loadConfig(cwd);
		const target = await saveConfig(cwd, {
			roles: { ...cfg.roles, slow: { model: "xiaomi/mi-ai", thinking: "xhigh", enabled: true } },
			features: { ...cfg.features, commit: true },
		});
		expect(target).toBe(globalConfigPath());

		const cfg2 = await loadConfig(cwd);
		expect(cfg2.roles.slow).toEqual({ model: "xiaomi/mi-ai", thinking: "xhigh", enabled: true });
		expect(cfg2.features.commit).toBe(true);
	});

	test("saveConfig creates the parent dir so persistence never hits ENOENT", async () => {
		const cwd = path.join(TMP, "empty-proj");
		await fs.mkdir(cwd, { recursive: true });
		const target = await saveConfig(cwd, { roles: { smol: { thinking: "low" } } });
		expect(target).toBe(globalConfigPath());
		expect((await loadConfig(cwd)).roles.smol).toEqual({ thinking: "low" });
	});

	test("a save writes only its sections: defaults, the other file's values and unknown keys are not baked in", async () => {
		const cwd = path.join(TMP, "scoped-proj");
		await fs.mkdir(path.join(cwd, ".pi"), { recursive: true });
		await fs.mkdir(path.dirname(globalConfigPath()), { recursive: true });
		await fs.writeFile(globalConfigPath(), JSON.stringify({ autoLearn: { minToolActivity: 9 } }));
		const project = path.join(cwd, ".pi", "pi-omp.json");
		await fs.writeFile(project, JSON.stringify({ commit: { dryRun: false }, laterKey: { keep: true } }));

		expect(await saveConfig(cwd, { persona: "friendly" })).toBe(project);
		expect(JSON.parse(await fs.readFile(project, "utf8"))).toEqual({ commit: { dryRun: false }, laterKey: { keep: true }, persona: "friendly" });
		expect(JSON.parse(await fs.readFile(globalConfigPath(), "utf8"))).toEqual({ autoLearn: { minToolActivity: 9 } });
	});

	test("a config file that cannot be read is refused, never overwritten", async () => {
		const cwd = path.join(TMP, "corrupt-proj");
		await fs.mkdir(path.join(cwd, ".pi"), { recursive: true });
		const project = path.join(cwd, ".pi", "pi-omp.json");
		for (const text of ['{"persona": ', "[1]"]) {
			await fs.writeFile(project, text);
			await expect(saveConfig(cwd, { persona: "pragmatic" })).rejects.toThrow(/it was not overwritten/);
			expect(await fs.readFile(project, "utf8")).toBe(text);
		}
	});
});
