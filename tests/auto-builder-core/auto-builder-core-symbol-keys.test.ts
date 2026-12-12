import { describe, expect, it } from "vitest";

import { deepClone, deepEquals } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

const traceId = Symbol("traceId");
const hidden = Symbol("hidden");

type Message = {
	body: string;
	meta?: { [traceId]?: string; source: string };
	[traceId]?: string;
};

class MessageBuilder extends CeriosAutoBuilder<Message>() {
	static create(): MessageBuilder {
		return new MessageBuilder();
	}
}

/** Takes its data over itself. */
class Envelope {
	body!: string;
	[traceId]?: string;

	constructor(data?: Partial<Envelope>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

/** Has no constructor, so the builder assigns every value afterwards. */
class Note {
	body = "";
	[traceId]?: string;
}

class EnvelopeBuilder extends CeriosClassAutoBuilder(Envelope) {}
class NoteBuilder extends CeriosClassAutoBuilder(Note) {}

// `Object.keys` leaves symbols out, so every copy the builders make used to drop a
// symbol-keyed value without a word.
describe("deepClone - symbol-keyed properties", () => {
	it("keeps an enumerable symbol-keyed property, deep-copying its value", () => {
		const source = { [traceId]: { id: "abc" }, name: "x" };
		const cloned = deepClone(source);

		expect(cloned[traceId]).toEqual({ id: "abc" });
		expect(cloned[traceId]).not.toBe(source[traceId]);
		expect(cloned.name).toBe("x");
	});

	it("leaves out a non-enumerable symbol-keyed property, as object spread does", () => {
		const source = { name: "x" };
		Object.defineProperty(source, hidden, { value: "secret", enumerable: false });

		const cloned = deepClone(source) as Record<symbol, unknown>;

		expect(cloned[hidden]).toBeUndefined();
		expect(({ ...source } as Record<symbol, unknown>)[hidden]).toBeUndefined();
	});

	it("keeps symbol-keyed properties of a class instance", () => {
		const cloned = deepClone(new Envelope({ body: "b", [traceId]: "abc" }));

		expect(cloned).toBeInstanceOf(Envelope);
		expect(cloned[traceId]).toBe("abc");
	});
});

describe("deepEquals - symbol-keyed properties", () => {
	it("tells apart two objects that differ only under a symbol key", () => {
		expect(deepEquals({ a: 1, [traceId]: "x" }, { a: 1, [traceId]: "y" })).toBe(false);
		expect(deepEquals({ a: 1, [traceId]: "x" }, { a: 1 })).toBe(false);
		expect(deepEquals({ a: 1, [traceId]: "x" }, { a: 1, [traceId]: "x" })).toBe(true);
	});
});

describe("object builders - symbol-keyed properties", () => {
	it("keeps a symbol-keyed property inside a value passed to a setter", () => {
		const message = MessageBuilder.create()
			.body("hello")
			.meta({ [traceId]: "abc", source: "test" })
			.build();

		expect(message.meta?.[traceId]).toBe("abc");
	});

	it("keeps a top-level symbol-keyed property from seed data", () => {
		const builder = new MessageBuilder({ [traceId]: "abc" }).body("hello");

		expect(builder.build()[traceId]).toBe("abc");
		expect(builder.buildPartial()[traceId]).toBe("abc");
		expect(builder.clone().build()[traceId]).toBe("abc");
	});

	it("keeps a symbol-keyed property through from()", () => {
		const built = MessageBuilder.from({ body: "hello", [traceId]: "abc" })
			.body("changed")
			.build();

		expect(built).toEqual({ body: "changed", [traceId]: "abc" });
	});

	it("keeps it through the hardening build variants", () => {
		const builder = new MessageBuilder({ [traceId]: "abc" }).body("hello");

		expect(builder.buildDeepFrozen()[traceId]).toBe("abc");
		expect(builder.buildSealed()[traceId]).toBe("abc");
	});

	it("generates no setter for a symbol key", () => {
		const builder = MessageBuilder.create();

		// Symbols are forwarded to the builder itself, never turned into setters.
		expect(Reflect.get(builder, traceId)).toBeUndefined();
	});
});

describe("class builders - symbol-keyed properties", () => {
	it("keeps a seeded symbol-keyed property when the constructor takes the data over", () => {
		const envelope = new EnvelopeBuilder({ [traceId]: "abc" }).body("hello").build();

		expect(envelope).toBeInstanceOf(Envelope);
		expect(envelope[traceId]).toBe("abc");
	});

	it("assigns a seeded symbol-keyed property when the class has no constructor", () => {
		const note = new NoteBuilder({ [traceId]: "abc" }).body("hello").build();

		expect(note).toBeInstanceOf(Note);
		expect(note.body).toBe("hello");
		expect(note[traceId]).toBe("abc");
	});

	it("keeps a symbol-keyed property through from()", () => {
		const rebuilt = EnvelopeBuilder.from(new Envelope({ body: "hello", [traceId]: "abc" })).build();

		expect(rebuilt[traceId]).toBe("abc");
	});
});
