import { describe, expect, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// Inputs that used to fail with a bare TypeError, far from the mistake, now fail with a
// CeriosBuilderError where the mistake is made.

function captureError(fn: () => unknown): CeriosBuilderError {
	try {
		fn();
	} catch (error) {
		return error as CeriosBuilderError;
	}
	return expect.unreachable("should have thrown");
}

interface User {
	id: string;
}

class UserBuilder extends CeriosAutoBuilder<User>() {}

class Person {
	name!: string;

	constructor(data?: Partial<Person>) {
		Object.assign(this, data);
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {}

const computed = Symbol("computed");

class Entry {
	label?: string;

	constructor(data?: Partial<Entry>) {
		Object.assign(this, data);
	}

	get [computed](): string {
		return "computed by the class";
	}
}

class EntryBuilder extends CeriosClassAutoBuilder(Entry) {}

describe("a getter-only accessor under a symbol key", () => {
	it("is rejected in the seed data, like one under a string key", () => {
		const error = captureError(() => new EntryBuilder({ [computed]: "x" }));

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect(error.code).toBe("READ_ONLY_ACCESSOR");
		expect(error.message).toContain("Symbol(computed)");
	});

	it("is rejected by setProperty", () => {
		const untyped = new EntryBuilder() as unknown as { setProperty(key: symbol, value: unknown): unknown };

		expect(captureError(() => untyped.setProperty(computed, "x")).code).toBe("READ_ONLY_ACCESSOR");
	});
});

describe("a validator that is not a function", () => {
	it.each([
		["the object builder", (): unknown => new UserBuilder({}, { validators: [undefined as never] })],
		["the class builder", (): unknown => new PersonBuilder({}, { validators: [undefined as never] })],
	])("is rejected when the constructor receives it, on %s", (_, construct) => {
		const error = captureError(construct);

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toBe(
			"Invalid builder options: validators[0] must be a function that returns true, false or an error message, but received undefined.",
		);
	});

	it("is rejected when validators is not an array", () => {
		const error = captureError(() => new UserBuilder({}, { validators: (() => true) as never }));

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toBe(
			"Invalid builder options: validators must be an array of functions, but received function.",
		);
	});

	it.each([
		["addValidator", (): unknown => new UserBuilder().addValidator(undefined as never)],
		["addValidator", (): unknown => new PersonBuilder().addValidator(null as never)],
		["addInstanceValidator", (): unknown => new PersonBuilder().addInstanceValidator("check" as never)],
	])("is rejected by %s", (method, add) => {
		const error = captureError(add);

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toMatch(
			new RegExp(`^${method}\\(\\) expects a function that returns true, false or an error message, but received `),
		);
	});
});

describe("CeriosClassAutoBuilder with something that is not a class", () => {
	it("names a circular import as the likely cause of undefined", () => {
		const error = captureError(() => CeriosClassAutoBuilder(undefined as never));

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toBe(
			"CeriosClassAutoBuilder expects a class, but received undefined. " +
				"This is usually a circular import: the module that declares the class has not finished loading where the builder is declared.",
		);
	});

	it("rejects any other value", () => {
		const error = captureError(() => CeriosClassAutoBuilder({ prototype: Person.prototype } as never));

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toBe("CeriosClassAutoBuilder expects a class, but received object.");
	});
});

describe("CeriosClassAutoBuilder options that are not a plain object", () => {
	it("accepts an object without a prototype", () => {
		const options = Object.assign(Object.create(null) as object, {}) as never;

		expect(CeriosClassAutoBuilder(Person, options)).toBe(CeriosClassAutoBuilder(Person));
	});

	it("rejects an object whose prototype has no constructor", () => {
		const error = captureError(() => CeriosClassAutoBuilder(Person, Object.create(Object.create(null)) as never));

		expect(error.message).toContain("expected a plain object but received an instance of a class");
	});

	it("are rejected", () => {
		const error = captureError(() => CeriosClassAutoBuilder(Person, new Map() as never));

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toBe(
			"Invalid CeriosClassAutoBuilder options: expected a plain object but received an instance of Map. The options are { construct?: (data) => instance }.",
		);
	});
});

describe("an own __proto__ key in a class builder's seed data", () => {
	class Plain {
		name?: string;

		constructor(data?: Partial<Plain>) {
			Object.assign(this, data);
		}

		greet(): string {
			return "hi";
		}
	}
	class PlainBuilder extends CeriosClassAutoBuilder(Plain) {}

	// What JSON.parse makes of untrusted input: an own property named __proto__.
	const parsed = (): Plain => JSON.parse('{"name":"x","__proto__":{"isAdmin":true}}') as Plain;

	it.each([
		["the seed data", (): unknown => new PlainBuilder(parsed())],
		["from()", (): unknown => PlainBuilder.from(parsed())],
	])("is rejected in %s, like a setter for it", (_, seed) => {
		const error = captureError(seed);

		expect(error.code).toBe("UNSAFE_PROPERTY_KEY");
		expect(error.message).toContain('Unsafe property key "__proto__"');
	});

	it("is not confused with the inherited accessor every object has", () => {
		expect(new PlainBuilder({ name: "x" }).build()).toBeInstanceOf(Plain);
	});
});
