import { describe, expect, expectTypeOf, it } from "vitest";

import { builderClone, deepClone } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { Path } from "../../src/cerios-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// Cases found by reviewing the copy, freeze and path changes. Each one failed before its fix.

class BoundedMap extends Map<string, number> {
	#max = 2;

	override set(key: string, value: number): this {
		if (this.size >= this.#max) {
			throw new Error("full");
		}
		return super.set(key, value);
	}
}

class NotifyingSet extends Set<string> {
	listeners: Array<(value: string) => void> = [];

	override add(value: string): this {
		this.listeners.forEach((listener) => listener(value));
		return super.add(value);
	}
}

class ZonedDate extends Date {
	#zone: string;

	constructor(time: number, zone: string) {
		super(time);
		this.#zone = zone;
	}

	get zone(): string {
		return this.#zone;
	}

	[builderClone](): ZonedDate {
		return new ZonedDate(this.getTime(), this.#zone);
	}
}

class Registry {
	entries: string[] = [];
	cache?: Record<string, number>;

	[builderClone](): this {
		return this;
	}
}

type Holder = {
	limits?: BoundedMap;
	seen?: NotifyingSet;
	at?: ZonedDate;
	registry?: Registry;
	controller?: AbortController;
	signal?: AbortSignal;
	config?: Record<string, unknown>;
	nested?: { deep: { value: number } };
};

class HolderBuilder extends CeriosAutoBuilder<Holder>() {}

class Job {
	readonly controller = new AbortController();
	name!: string;

	constructor(data?: Partial<Job>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class JobBuilder extends CeriosClassAutoBuilder(Job) {}

describe("copying a Map or Set subclass that overrides set() or add()", () => {
	it("carries the fields a subclass adds, so its own methods keep working on the copy", () => {
		const seen = new NotifyingSet();
		const heard: string[] = [];
		seen.listeners.push((value) => heard.push(value));
		seen.add("x");

		const built = new HolderBuilder().seen(seen).build();
		built.seen?.add("y");

		expect(built.seen?.listeners).toHaveLength(1);
		expect(built.seen?.listeners).not.toBe(seen.listeners);
		expect([...(built.seen ?? [])]).toEqual(["x", "y"]);
		expect(heard).toEqual(["x", "y"]);
		expect(seen.has("y")).toBe(false);
	});

	it("fills the copy without running the subclass's override", () => {
		// Filled after construction: `new BoundedMap([...])` would call the override before
		// the class's own fields exist, which is the same problem in the class itself.
		const limits = new BoundedMap();
		limits.set("a", 1);
		const seen = new NotifyingSet();
		seen.add("x");

		const built = new HolderBuilder().limits(limits).seen(seen).build();

		expect(built.limits).toBeInstanceOf(BoundedMap);
		expect(built.limits?.get("a")).toBe(1);
		expect(built.seen).toBeInstanceOf(NotifyingSet);
		expect(built.seen?.has("x")).toBe(true);
	});
});

describe("builderClone", () => {
	it("is used for a class that extends Date", () => {
		const built = new HolderBuilder().at(new ZonedDate(0, "UTC")).build();

		expect(built.at).toBeInstanceOf(ZonedDate);
		expect(built.at?.zone).toBe("UTC");
		expect(built.at?.getTime()).toBe(0);
	});

	it("is not looked up through a Proxy's get trap", () => {
		const strict = new Proxy<Record<string, unknown>>(
			{ retries: 3 },
			{
				get(target, key): unknown {
					if (!(key in target)) {
						throw new Error(`unknown property ${String(key)}`);
					}
					return target[key as string];
				},
			},
		);

		expect(new HolderBuilder().config(strict).build().config).toEqual({ retries: 3 });
	});

	it("ignores a result that is not an object, and copies the value the usual way", () => {
		const answersEverything = new Proxy<Record<string, unknown>>(
			{ retries: 3 },
			{
				has: (): boolean => true,
				get: (target, key): unknown => (key in target ? target[key as string] : (): undefined => undefined),
			},
		);
		const forgotReturn = { retries: 3, [builderClone]: (): undefined => undefined };

		expect(new HolderBuilder().config(answersEverything).build().config).toEqual({ retries: 3 });
		expect(deepClone(forgotReturn).retries).toBe(3);
		expect(deepClone(forgotReturn)).not.toBe(forgotReturn);
	});
});

describe("copying a typed array after an object that only has a typed array's prototype", () => {
	it("still gives a working typed array, Buffer and DataView", () => {
		const stubs = {
			bytes: Object.create(Uint8Array.prototype) as object,
			view: Object.create(DataView.prototype) as object,
		};
		deepClone(stubs);

		const copy = deepClone({ bytes: new Uint8Array([1, 2, 3]), view: new DataView(new ArrayBuffer(4)) });

		expect(ArrayBuffer.isView(copy.bytes)).toBe(true);
		expect(copy.bytes.length).toBe(3);
		expect(copy.view.byteLength).toBe(4);
	});

	it("copies by what a value is now, when a class was given another parent after a first copy", () => {
		class Legacy {
			label = "x";
		}
		deepClone(new Legacy());
		Object.setPrototypeOf(Legacy.prototype, Map.prototype);
		const reparented = Object.setPrototypeOf(new Map([["k", 1]]), Legacy.prototype) as Map<string, number>;

		const copy = deepClone(reparented);

		expect(copy).not.toBe(reparented);
		expect(Map.prototype.get.call(copy, "k")).toBe(1);
	});
});

describe("a builder seeded with an instance whose builderClone returns itself", () => {
	class Shared {
		entries: string[] = [];

		constructor(data?: Partial<Shared>) {
			if (data) {
				Object.assign(this, data);
			}
		}

		[builderClone](): this {
			return this;
		}
	}

	class SharedBuilder extends CeriosClassAutoBuilder(Shared) {}

	it("builds from its own copy of that instance, so a deep freeze does not reach the caller's", () => {
		const mine = new Shared({ entries: ["a"] });

		const built = SharedBuilder.from(mine).buildDeepFrozen();
		const seeded = new SharedBuilder(mine).buildPartial();

		expect(built).not.toBe(mine);
		expect(built.entries).not.toBe(mine.entries);
		expect(seeded).not.toBe(mine);
		expect(seeded.entries).not.toBe(mine.entries);
		expect(() => mine.entries.push("b")).not.toThrow();
		expect(built.entries).toEqual(["a"]);
	});
});

describe("buildDeepFrozen() reaches a value under a symbol key", () => {
	it("freezes it like any other property", () => {
		const tag = Symbol("tag");
		const seed = { [tag]: { inner: { value: 1 } } } as Holder;

		const frozen = new HolderBuilder(seed).buildDeepFrozen() as Record<symbol, { inner: { value: number } }>;

		expect(Object.isFrozen(frozen[tag])).toBe(true);
		expect(Object.isFrozen(frozen[tag].inner)).toBe(true);
	});
});

describe("buildDeepFrozen() and buildDeepSealed() leave shared values alone", () => {
	it("does not freeze a value that builderClone hands back as it is", () => {
		const registry = new Registry();

		const frozen = new HolderBuilder()
			.registry(registry)
			.nested({ deep: { value: 1 } })
			.buildDeepFrozen();
		new HolderBuilder().registry(registry).buildDeepSealed();

		expect(frozen.registry).toBe(registry);
		expect(Object.isFrozen(registry)).toBe(false);
		expect(Object.isSealed(registry)).toBe(false);
		expect(Object.isFrozen(registry.entries)).toBe(false);
		registry.entries.push("still works");
		registry.cache = { hits: 1 };
		expect(registry.cache).toEqual({ hits: 1 });
		// Everything the builder did copy is still frozen all the way down.
		expect(Object.isFrozen(frozen.nested?.deep)).toBe(true);
	});

	it("does not freeze an AbortController or its signal, so it can still abort", () => {
		const controller = new AbortController();

		const frozen = new HolderBuilder().controller(controller).signal(controller.signal).buildDeepFrozen();

		expect(frozen.controller).toBe(controller);
		expect(() => controller.abort()).not.toThrow();
		expect(frozen.signal?.aborted).toBe(true);
	});

	it("does not freeze an AbortController the class creates for itself", () => {
		const job = new JobBuilder().name("sync").buildDeepFrozen();

		expect(Object.isFrozen(job)).toBe(true);
		expect(() => job.controller.abort()).not.toThrow();
		expect(job.controller.signal.aborted).toBe(true);
	});
});

describe("Path for types that only look like a built-in", () => {
	interface Alert {
		name: string;
		message: string;
		meta: { severity: string };
	}

	interface Chunk {
		buffer: { id: string };
		byteLength: number;
		byteOffset: number;
	}

	/** Stands in for `BigInt64Array` and `Float16Array`, which this project's `lib` does not have. */
	type FutureTypedArray = ArrayBufferView & {
		readonly BYTES_PER_ELEMENT: number;
		readonly length: number;
		at(index: number): bigint | undefined;
	};

	interface Page {
		alert: Alert;
		chunk: Chunk;
		failure: Error;
		bytes: Uint8Array;
		ids: FutureTypedArray;
		tags: ReadonlyArray<string>;
		pair: readonly [string, number];
	}

	it("still offers the nested paths of a type with name and message, or with buffer fields", () => {
		expectTypeOf<"alert.meta.severity">().toExtend<Path<Page>>();
		expectTypeOf<"alert.name">().toExtend<Path<Page>>();
		expectTypeOf<"chunk.buffer.id">().toExtend<Path<Page>>();
		expectTypeOf<"failure.message">().toExtend<Path<Page>>();
	});

	it("still stops at a real typed array, including the ones that cannot be named in every lib", () => {
		expectTypeOf<"bytes">().toExtend<Path<Page>>();
		expectTypeOf<"bytes.length">().not.toExtend<Path<Page>>();
		expectTypeOf<"ids">().toExtend<Path<Page>>();
		expectTypeOf<"ids.length">().not.toExtend<Path<Page>>();
		expectTypeOf<"ids.buffer.byteLength">().not.toExtend<Path<Page>>();
	});

	it("stops at a read-only array and a read-only tuple, as at any array", () => {
		expectTypeOf<"tags">().toExtend<Path<Page>>();
		expectTypeOf<"tags.length">().not.toExtend<Path<Page>>();
		expectTypeOf<"pair">().toExtend<Path<Page>>();
		expectTypeOf<"pair.length">().not.toExtend<Path<Page>>();
	});

	it("accepts such a path as a runtime required field", () => {
		class PageBuilder extends CeriosAutoBuilder<Page>() {
			constructor() {
				super({}, { requiredFields: ["alert.meta.severity"] });
			}
		}
		const alert: Alert = { name: "n", message: "m", meta: { severity: "high" } };

		expect(new PageBuilder().alert(alert).buildWithoutCompileTimeValidation().alert.meta.severity).toBe("high");
	});
});
