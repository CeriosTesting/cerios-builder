import { describe, expect, expectTypeOf, it } from "vitest";

import { builderClone, deepClone } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { Path } from "../../src/cerios-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import type { ClassPath } from "../../src/cerios-class-builder";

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
		subarray(begin?: number, end?: number): FutureTypedArray;
		copyWithin(target: number, start: number, end?: number): FutureTypedArray;
	};

	/** Data that has every property a typed array has, but none of its methods. */
	interface Tensor {
		buffer: { id: string };
		byteLength: number;
		byteOffset: number;
		BYTES_PER_ELEMENT: number;
		length: number;
		shape: { rows: number };
	}

	interface Page {
		alert: Alert;
		chunk: Chunk;
		failure: Error;
		bytes: Uint8Array;
		ids: FutureTypedArray;
		tensor: Tensor;
		tags: ReadonlyArray<string>;
		pair: readonly [string, number];
		lines: ReadonlyArray<{ sku: string }>;
	}

	it("still offers the nested paths of a type with name and message, or with buffer fields", () => {
		expectTypeOf<"alert.meta.severity">().toExtend<Path<Page>>();
		expectTypeOf<"alert.name">().toExtend<Path<Page>>();
		expectTypeOf<"chunk.buffer.id">().toExtend<Path<Page>>();
		expectTypeOf<"failure.message">().toExtend<Path<Page>>();
		expectTypeOf<"tensor.shape.rows">().toExtend<Path<Page>>();
	});

	it("still stops at a real typed array, including the ones that cannot be named in every lib", () => {
		expectTypeOf<"bytes">().toExtend<Path<Page>>();
		expectTypeOf<"bytes.length">().not.toExtend<Path<Page>>();
		expectTypeOf<"ids">().toExtend<Path<Page>>();
		expectTypeOf<"ids.length">().not.toExtend<Path<Page>>();
		expectTypeOf<"ids.buffer.byteLength">().not.toExtend<Path<Page>>();
	});

	it("follows a read-only array or tuple into its elements, as it always did", () => {
		expectTypeOf<"tags">().toExtend<Path<Page>>();
		expectTypeOf<"pair.0">().toExtend<Path<Page>>();
		expectTypeOf<"lines.0.sku">().toExtend<Path<Page>>();

		const config = { retry: { delays: [100, 200] }, hosts: [{ url: "a" }] } as const;
		expectTypeOf<"retry.delays.0">().toExtend<Path<typeof config>>();
		expectTypeOf<"hosts.0.url">().toExtend<Path<typeof config>>();
	});

	it("offers a read-only array's or tuple's elements themselves, and not its methods or length", () => {
		interface Order {
			lines: readonly { sku: string }[];
			pair: readonly [string, number];
		}
		class OrderClass {
			lines!: readonly { sku: string }[];
			pair!: readonly [string, { code: string }];
		}

		expectTypeOf<"lines.0" | "lines.12" | "pair.0" | "pair.1">().toExtend<Path<Order>>();
		expectTypeOf<"lines.map">().not.toExtend<Path<Order>>();
		expectTypeOf<"lines.length">().not.toExtend<Path<Order>>();
		expectTypeOf<"pair.includes">().not.toExtend<Path<Order>>();
		expectTypeOf<"pair.2">().not.toExtend<Path<Order>>();

		expectTypeOf<"lines.0" | "lines.0.sku" | "pair.1" | "pair.1.code">().toExtend<ClassPath<OrderClass>>();
		expectTypeOf<"lines.length">().not.toExtend<ClassPath<OrderClass>>();
		expectTypeOf<"pair.length">().not.toExtend<ClassPath<OrderClass>>();
	});

	it("checks a path into a read-only array element at runtime", () => {
		class PageBuilder extends CeriosAutoBuilder<Page>() {
			constructor() {
				super({}, { requiredFields: ["lines.0.sku"] });
			}
		}
		expect(() => new PageBuilder().lines([]).buildWithoutCompileTimeValidation()).toThrow(
			"Missing required fields: lines.0.sku",
		);
		expect(new PageBuilder().lines([{ sku: "A1" }]).buildWithoutCompileTimeValidation().lines[0]?.sku).toBe("A1");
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

describe("a builder seeded with an instance that copies itself through builderClone", () => {
	class Money {
		#cents: number;

		constructor(data?: { cents?: number }) {
			this.#cents = data?.cents ?? 0;
		}

		get cents(): number {
			return this.#cents;
		}

		[builderClone](): Money {
			return new Money({ cents: this.#cents });
		}
	}

	class MoneyBuilder extends CeriosClassAutoBuilder(Money) {}

	it("builds from the copy the method made, private state included", () => {
		const money = new Money({ cents: 500 });

		expect(MoneyBuilder.from(money).build().cents).toBe(500);
		expect(new MoneyBuilder(money).buildUnsafe().cents).toBe(500);
		expect(MoneyBuilder.from(money).buildPartial().cents).toBe(500);
		expect(MoneyBuilder.from(money).build()).not.toBe(money);
	});

	it("does the same for a Map subclass", () => {
		class Registry extends Map<string, number> {
			[builderClone](): Registry {
				return new Registry(this);
			}
		}
		class Holder extends CeriosAutoBuilder<Registry>() {}

		const registry = new Registry([["a", 1]]);
		const built = Holder.from(registry).buildUnsafe();

		expect(built).toBeInstanceOf(Registry);
		expect(built).not.toBe(registry);
		expect(built.get("a")).toBe(1);
	});
});

describe("a class re-parented above its direct parent after it was copied", () => {
	class Holder extends CeriosAutoBuilder<{ value: object }>() {}

	it("is copied as what its prototype chain makes it now", () => {
		class Base {}
		class Stamp extends Base {}
		new Holder().value(new Stamp()).build();

		Object.setPrototypeOf(Base.prototype, Date.prototype);
		const stamp = new Date(5);
		Object.setPrototypeOf(stamp, Stamp.prototype);
		const built = new Holder().value(stamp).build().value as Date;

		expect(built).toBeInstanceOf(Date);
		expect(built.getTime()).toBe(5);
	});
});

describe("a seed that is a proxy whose has trap throws for unknown keys", () => {
	it("is copied like any object", () => {
		const target = { a: { b: 1 } };
		const strict = new Proxy(target, {
			has(object, key): boolean {
				if (!(key in object)) {
					throw new Error(`unknown key ${String(key)}`);
				}
				return true;
			},
		});
		class Builder extends CeriosAutoBuilder<{ a: { b: number } }>() {}

		const built = new Builder(strict).buildUnsafe();

		expect(built).toEqual({ a: { b: 1 } });
		expect(built.a).not.toBe(target.a);
	});
});

describe("buildDeepFrozen() and a value under a non-enumerable symbol", () => {
	it("leaves it alone, as internal bookkeeping", () => {
		const hidden = Symbol("hidden");
		const bookkeeping = { listeners: [] as string[] };
		class Widget {
			name?: string;

			constructor(data: Partial<Widget> = {}) {
				Object.defineProperty(this, hidden, { value: bookkeeping, enumerable: false });
				this.name = data.name;
			}
		}
		class WidgetBuilder extends CeriosClassAutoBuilder(Widget) {}

		const built = new WidgetBuilder().name("w").buildDeepFrozen();

		expect(Object.isFrozen(built)).toBe(true);
		expect(Object.isFrozen(bookkeeping)).toBe(false);
	});
});

describe("a class that extends a typed array or ArrayBuffer", () => {
	class Holder extends CeriosAutoBuilder<{ bytes: Uint8Array; buffer: ArrayBuffer }>() {}

	it("keeps its class and its fields", () => {
		class Tagged extends Uint8Array {
			tag = "default";
		}
		class TaggedBuffer extends ArrayBuffer {
			tag = "default";
		}
		const bytes = new Tagged([1, 2]);
		bytes.tag = "changed";
		const buffer = new TaggedBuffer(2);
		buffer.tag = "changed";

		const built = new Holder().bytes(bytes).buffer(buffer).build();

		expect(built.bytes).toBeInstanceOf(Tagged);
		expect([...built.bytes]).toEqual([1, 2]);
		expect((built.bytes as Tagged).tag).toBe("changed");
		expect(built.buffer).toBeInstanceOf(TaggedBuffer);
		expect(built.buffer.byteLength).toBe(2);
		expect((built.buffer as TaggedBuffer).tag).toBe("changed");
	});

	it("copies a field added after construction, and the objects its fields hold", () => {
		class Tagged extends Uint8Array {
			meta = { source: "default" };
		}
		const bytes = new Tagged([1]) as Tagged & { extra?: string };
		bytes.meta.source = "sensor";
		bytes.extra = "added";

		const built = new Holder().bytes(bytes).buildUnsafe().bytes as Tagged & { extra?: string };

		expect(built.meta).toEqual({ source: "sensor" });
		expect(built.meta).not.toBe(bytes.meta);
		expect(built.extra).toBe("added");
	});

	it("keeps a cycle through one of its fields", () => {
		class Linked extends Uint8Array {
			self: unknown = null;
		}
		class LinkedBuffer extends ArrayBuffer {
			self: unknown = null;
		}
		const bytes = new Linked([1]);
		bytes.self = bytes;
		const buffer = new LinkedBuffer(1);
		buffer.self = buffer;

		const built = new Holder().bytes(bytes).buffer(buffer).build();

		expect((built.bytes as Linked).self).toBe(built.bytes);
		expect((built.buffer as LinkedBuffer).self).toBe(built.buffer);
	});

	it("gives #private fields the values the constructor gives them, so its methods keep working", () => {
		class Sealed extends Uint8Array {
			#secret = "fresh";
			label = "default";

			reveal(): string {
				return this.#secret;
			}
		}
		const bytes = new Sealed([1]);
		bytes.label = "changed";

		const built = new Holder().bytes(bytes).buildUnsafe().bytes as Sealed;

		expect(built.reveal()).toBe("fresh");
		expect(built.label).toBe("changed");
	});

	it("leaves a property the constructor made non-configurable as the constructor made it", () => {
		class Fixed extends Uint8Array {
			constructor(length: number | ArrayLike<number>) {
				super(length as number);
				Object.defineProperty(this, "kind", { value: "fixed", enumerable: true });
			}
		}
		const bytes = new Fixed([1, 2]);

		const built = new Holder().bytes(bytes).buildUnsafe().bytes as Fixed & { kind: string };

		expect(built.kind).toBe("fixed");
		expect([...built]).toEqual([1, 2]);
	});

	it("keeps its class and fields when its Symbol.species names another class", () => {
		class Handed extends Uint8Array {
			static get [Symbol.species](): Uint8ArrayConstructor {
				return Uint8Array;
			}
			tag = "default";
		}
		const bytes = new Handed([1, 2]);
		bytes.tag = "changed";

		const built = new Holder().bytes(bytes).buildUnsafe().bytes as Handed;

		expect(built).toBeInstanceOf(Handed);
		expect([...built]).toEqual([1, 2]);
		expect(built.tag).toBe("changed");
	});

	it("copies every field when the class overrides length", () => {
		class Padded extends Uint8Array {
			tag = "default";

			override get length(): number {
				return 0;
			}
		}
		const bytes = new Padded([1, 2, 3]);
		bytes.tag = "changed";

		const built = new Holder().bytes(bytes).buildUnsafe().bytes as Padded;

		expect(built.tag).toBe("changed");
		expect(built.byteLength).toBe(3);
	});

	it("copies a plain typed array, a Buffer and a plain ArrayBuffer as before", () => {
		// Through globalThis: this project compiles without Node's types.
		type NodeBuffer = Uint8Array & { toString(): string };
		const NodeBuffer = (
			globalThis as unknown as { Buffer: { from(text: string): NodeBuffer; isBuffer(value: unknown): boolean } }
		).Buffer;
		class Binary extends CeriosAutoBuilder<{ bytes: Uint8Array; data: NodeBuffer; buffer: ArrayBuffer }>() {}
		const buffer = new ArrayBuffer(2);
		new Uint8Array(buffer).set([5, 6]);

		const built = new Binary()
			.bytes(new Uint8Array([1, 2]))
			.data(NodeBuffer.from("hi"))
			.buffer(buffer)
			.build();

		expect(Object.getPrototypeOf(built.bytes)).toBe(Uint8Array.prototype);
		expect(NodeBuffer.isBuffer(built.data)).toBe(true);
		expect(built.data.toString()).toBe("hi");
		expect(Object.getPrototypeOf(built.buffer)).toBe(ArrayBuffer.prototype);
		expect([...new Uint8Array(built.buffer)]).toEqual([5, 6]);
	});
});

describe("a class that extends DataView", () => {
	it("keeps its class and its fields", () => {
		// Through a cast: this project's `lib` types DataView as a generic interface, which a
		// class cannot extend by name.
		const PlainView = DataView as unknown as new (buffer: ArrayBuffer) => DataView;
		class TaggedView extends PlainView {
			tag = "default";
		}
		class Holder extends CeriosAutoBuilder<{ view: DataView }>() {}
		const view = new TaggedView(new ArrayBuffer(2));
		view.setUint8(0, 7);
		view.tag = "changed";

		const built = new Holder().view(view).build().view as TaggedView;

		expect(built).toBeInstanceOf(TaggedView);
		expect(built.getUint8(0)).toBe(7);
		expect(built.tag).toBe("changed");
		expect(built.buffer).not.toBe(view.buffer);
	});

	it("keeps a cycle through one of its fields", () => {
		const PlainView = DataView as unknown as new (buffer: ArrayBuffer) => DataView;
		class LinkedView extends PlainView {
			owner: unknown = null;
		}
		class Holder extends CeriosAutoBuilder<{ view: DataView }>() {}
		const view = new LinkedView(new ArrayBuffer(2));
		view.owner = view;

		const built = new Holder().view(view).build().view as LinkedView;

		expect(built).toBeInstanceOf(LinkedView);
		expect(built.owner).toBe(built);
	});
});
