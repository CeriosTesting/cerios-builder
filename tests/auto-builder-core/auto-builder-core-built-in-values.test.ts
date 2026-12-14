import { describe, expect, it } from "vitest";

import { deepClone } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

type Upload = {
	content?: Uint8Array;
	raw?: ArrayBuffer;
	source?: URL;
	failure?: Error;
	pending?: Promise<number>;
};

class UploadBuilder extends CeriosAutoBuilder<Upload>() {
	static create(): UploadBuilder {
		return new UploadBuilder();
	}
}

class Attachment {
	content!: Uint8Array;
	source!: URL;

	constructor(data?: Partial<Attachment>) {
		if (data) {
			Object.assign(this, data);
		}
	}

	size(): number {
		return this.content.length;
	}
}

class AttachmentBuilder extends CeriosClassAutoBuilder(Attachment) {
	static create(): AttachmentBuilder {
		return new AttachmentBuilder();
	}
}

// Typed locally rather than through Node's type definitions, which this project's
// tsconfig does not load.
type NodeBuffer = Uint8Array & { toString(): string };
const NodeBuffer = (
	globalThis as unknown as { Buffer: { from(text: string): NodeBuffer; isBuffer(value: unknown): boolean } }
).Buffer;

class HttpError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
		this.name = "HttpError";
	}
}

// These values keep their data in internal slots, not in properties. Copying their keys onto
// a fresh object with the right prototype gave something that passed `instanceof` and threw
// "called on incompatible receiver" as soon as it was used.
describe("deepClone - binary data", () => {
	it("copies a Uint8Array into a working, independent Uint8Array", () => {
		const source = new Uint8Array([1, 2, 3]);
		const cloned = deepClone({ content: source }).content;

		expect(cloned).toBeInstanceOf(Uint8Array);
		expect([...cloned]).toEqual([1, 2, 3]);
		expect(cloned).not.toBe(source);

		cloned[0] = 9;
		expect(source[0]).toBe(1);
	});

	it("keeps the kind of typed array", () => {
		const cloned = deepClone({ samples: new Float64Array([1.5, 2.5]) }).samples;

		expect(cloned).toBeInstanceOf(Float64Array);
		expect([...cloned]).toEqual([1.5, 2.5]);
	});

	it("copies a Buffer into an independent Buffer", () => {
		const source = NodeBuffer.from("hello");
		const cloned = deepClone({ content: source }).content;

		expect(NodeBuffer.isBuffer(cloned)).toBe(true);
		expect(cloned.toString()).toBe("hello");

		cloned[0] = 72;
		expect(source.toString()).toBe("hello");
	});

	it("copies an ArrayBuffer", () => {
		const source = new Uint8Array([7, 8]).buffer;
		const cloned = deepClone({ raw: source }).raw;

		expect(cloned).toBeInstanceOf(ArrayBuffer);
		expect(cloned).not.toBe(source);
		expect([...new Uint8Array(cloned)]).toEqual([7, 8]);
	});

	it("copies a DataView with only the bytes it covers", () => {
		const source = new DataView(new Uint8Array([1, 2, 3, 4]).buffer, 1, 2);
		const cloned = deepClone({ view: source }).view;

		expect(cloned).toBeInstanceOf(DataView);
		expect(cloned.byteLength).toBe(2);
		expect(cloned.getUint8(0)).toBe(2);
		expect(cloned.buffer).not.toBe(source.buffer);
	});

	it("copies a typed array referenced twice only once", () => {
		const shared = new Uint8Array([1]);
		const cloned = deepClone({ a: shared, b: shared });

		expect(cloned.a).toBe(cloned.b);
	});
});

describe("deepClone - URL and URLSearchParams", () => {
	it("copies a URL into a working, independent URL", () => {
		const source = new URL("https://example.com/a?x=1");
		const cloned = deepClone({ source }).source;

		expect(cloned).toBeInstanceOf(URL);
		expect(cloned.href).toBe("https://example.com/a?x=1");
		expect(cloned).not.toBe(source);

		cloned.pathname = "/b";
		expect(source.pathname).toBe("/a");
	});

	it("copies URLSearchParams", () => {
		const source = new URLSearchParams({ q: "builder" });
		const cloned = deepClone({ query: source }).query;

		expect(cloned).toBeInstanceOf(URLSearchParams);
		expect(cloned.get("q")).toBe("builder");
		expect(cloned).not.toBe(source);
	});
});

describe("deepClone - Error", () => {
	it("keeps the message, the stack and the cause", () => {
		// `cause` is set the way `new Error(message, { cause })` sets it: own and non-enumerable.
		const source: Error & { cause?: unknown } = new Error("boom");
		Object.defineProperty(source, "cause", { value: "the cause", writable: true, configurable: true });
		const cloned = deepClone({ failure: source }).failure;

		expect(cloned).toBeInstanceOf(Error);
		expect(cloned).not.toBe(source);
		expect(cloned.message).toBe("boom");
		expect(cloned.stack).toBe(source.stack);
		expect(cloned.cause).toBe("the cause");
	});

	it("keeps those properties out of the enumerable keys, as on the original", () => {
		const cloned = deepClone({ failure: new Error("boom") }).failure;

		expect(Object.keys(cloned)).toEqual([]);
	});

	it("keeps the class and the own fields of a custom error", () => {
		const cloned = deepClone({ failure: new HttpError("Not Found", 404) }).failure;

		expect(cloned).toBeInstanceOf(HttpError);
		expect(cloned.name).toBe("HttpError");
		expect(cloned.message).toBe("Not Found");
		expect(cloned.status).toBe(404);
	});
});

describe("deepClone - values that cannot be copied", () => {
	it("hands back the same Promise", async () => {
		const source = Promise.resolve(42);
		const cloned = deepClone({ pending: source }).pending;

		expect(cloned).toBe(source);
		await expect(cloned).resolves.toBe(42);
	});

	it("hands back the same WeakMap and WeakSet", () => {
		const registry = new WeakMap<object, string>();
		const marks = new WeakSet<object>();
		const cloned = deepClone({ registry, marks });

		expect(cloned.registry).toBe(registry);
		expect(cloned.marks).toBe(marks);
	});

	it("hands back the same Blob", () => {
		const file = new Blob(["content"]);

		expect(deepClone({ file }).file).toBe(file);
	});
});

describe("builders holding built-in values", () => {
	it("builds an object whose binary content, URL and Error all work", () => {
		const upload = UploadBuilder.create()
			.content(new Uint8Array([1, 2, 3]))
			.raw(new ArrayBuffer(8))
			.source(new URL("https://example.com/file"))
			.failure(new Error("boom"))
			.build();

		expect(upload.content?.length).toBe(3);
		expect(upload.raw?.byteLength).toBe(8);
		expect(upload.source?.href).toBe("https://example.com/file");
		expect(upload.failure?.message).toBe("boom");
	});

	it("builds an object holding a Promise that still resolves", async () => {
		const upload = UploadBuilder.create().pending(Promise.resolve(7)).build();

		await expect(upload.pending).resolves.toBe(7);
	});

	it("keeps the built binary content independent of the builder", () => {
		const builder = UploadBuilder.create().content(new Uint8Array([1, 2, 3]));
		const first = builder.build();

		first.content?.fill(0);

		expect([...(builder.build().content ?? [])]).toEqual([1, 2, 3]);
	});

	it("seeds, clones and reads back built-in values without breaking them", () => {
		const seeded = UploadBuilder.from({ content: new Uint8Array([5]), source: new URL("https://example.com") });

		expect(seeded.clone().buildPartial().content?.[0]).toBe(5);
		expect(seeded.buildPartial().source?.host).toBe("example.com");
	});

	it("builds a class instance holding built-in values", () => {
		const attachment = AttachmentBuilder.create()
			.content(NodeBuffer.from("abc"))
			.source(new URL("https://example.com/a"))
			.build();

		expect(attachment).toBeInstanceOf(Attachment);
		expect(attachment.size()).toBe(3);
		expect(attachment.source.pathname).toBe("/a");
	});

	it("deep-freezes and deep-seals an object holding binary content", () => {
		const builder = UploadBuilder.create()
			.content(new Uint8Array([1, 2]))
			.source(new URL("https://example.com"));

		// JavaScript refuses to freeze or seal a typed array that has elements, so it is left
		// as it is rather than making the whole build throw.
		const frozen = builder.buildDeepFrozen();
		const sealed = builder.buildDeepSealed();

		expect(Object.isFrozen(frozen)).toBe(true);
		expect(frozen.content?.length).toBe(2);
		expect(Object.isSealed(sealed)).toBe(true);
		expect(sealed.content?.length).toBe(2);
	});
});

// Plain objects, arrays and classes already found to be ordinary skip the built-in checks.
// These pin that the shortcut never changes a result.
describe("deepClone - shortcut for ordinary objects", () => {
	class Order {
		constructor(
			public id: number,
			public placedAt: Date,
		) {}

		label(): string {
			return `order ${this.id}`;
		}
	}

	class TrackedUrl extends URL {}

	it("copies every instance of a class, not only the first one it meets", () => {
		const orders = [new Order(1, new Date(0)), new Order(2, new Date(1)), new Order(3, new Date(2))];

		const copies = deepClone(orders);

		expect(copies).toEqual(orders);
		copies.forEach((copy, index) => {
			expect(copy).not.toBe(orders[index]);
			expect(copy).toBeInstanceOf(Order);
			expect(copy.placedAt).not.toBe(orders[index].placedAt);
			expect(copy.label()).toBe(`order ${index + 1}`);
		});
	});

	it("still recognises a built-in, and a subclass of one, after ordinary classes were copied", () => {
		deepClone([new Order(1, new Date(0)), new Order(2, new Date(0))]);

		const source = { plain: new URL("https://example.com/a"), tracked: new TrackedUrl("https://example.com/b") };
		const copy = deepClone(source);

		expect(copy.plain).not.toBe(source.plain);
		expect(copy.plain.pathname).toBe("/a");
		expect(copy.tracked).not.toBe(source.tracked);
		expect(copy.tracked.pathname).toBe("/b");
	});

	it("copies an object without a prototype, and an array subclass", () => {
		class Stack extends Array<number> {}
		const bare = Object.assign(Object.create(null) as Record<string, unknown>, { nested: { value: 1 } });
		const stack = Stack.from([1, 2, 3]);

		const bareCopy = deepClone(bare);
		const stackCopy = deepClone(stack);

		expect(Object.getPrototypeOf(bareCopy)).toBeNull();
		expect(bareCopy.nested).toEqual({ value: 1 });
		expect(bareCopy.nested).not.toBe(bare.nested);
		expect([...stackCopy]).toEqual([1, 2, 3]);
		expect(stackCopy).not.toBe(stack);
	});

	it("keeps a symbol-keyed value next to string keys, in the same order", () => {
		const tag = Symbol("tag");
		const hidden = Symbol("hidden");
		const source: Record<PropertyKey, unknown> = { a: 1, [tag]: "t", b: 2 };
		Object.defineProperty(source, hidden, { value: "h", enumerable: false });

		const copy = deepClone(source);

		expect(Reflect.ownKeys(copy)).toEqual(["a", "b", tag]);
		expect(copy[tag]).toBe("t");
	});
});
