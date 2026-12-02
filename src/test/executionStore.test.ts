import * as assert from "assert";
import { ExecutionStore } from "@dhananjay-jsr/mcp-inspector-core";

suite("Execution store", () => {
	test("keeps multiple executions of the same tool newest first", () => {
		const store = new ExecutionStore();
		const first = store.add({
			toolName: "roll_dice",
			arguments: { sides: 6 },
			result: { content: [{ type: "text", text: "3" }] },
			status: "success",
			source: "manual",
		});
		const second = store.add({
			toolName: "roll_dice",
			arguments: { sides: 20 },
			status: "error",
			error: "boom",
			source: "view",
		});

		assert.notStrictEqual(first.id, second.id);
		assert.deepStrictEqual(store.list().map((item) => item.id), [second.id, first.id]);
		assert.strictEqual(store.get(first.id)?.arguments.sides, 6);
		assert.strictEqual(store.get(second.id)?.status, "error");
		assert.strictEqual(store.size, 2);
	});

	test("clears history without touching other state", () => {
		const store = new ExecutionStore();
		store.add({
			toolName: "echo",
			arguments: {},
			status: "success",
		});

		store.clear();
		assert.deepStrictEqual(store.list(), []);
		assert.strictEqual(store.size, 0);
	});

	test("bounds the history to the configured limit", () => {
		const store = new ExecutionStore(2);
		store.add({ toolName: "a", arguments: {}, status: "success" });
		store.add({ toolName: "b", arguments: {}, status: "success" });
		store.add({ toolName: "c", arguments: {}, status: "success" });

		assert.deepStrictEqual(
			store.list().map((item) => item.toolName),
			["c", "b"],
		);
	});
});
