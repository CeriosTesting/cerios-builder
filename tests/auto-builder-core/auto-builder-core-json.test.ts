import { describe, expect, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// A builder that reaches JSON.stringify is almost always a forgotten .build(): a request body
// built from it used to serialise the builder's internal fields without any error.

function captureError(fn: () => unknown): CeriosBuilderError {
	try {
		fn();
	} catch (error) {
		return error as CeriosBuilderError;
	}
	return expect.unreachable("should have thrown");
}

type User = { id: string; name?: string };

class UserBuilder extends CeriosAutoBuilder<User>() {}

class Person {
	name!: string;

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {}

describe("JSON.stringify(builder)", () => {
	it("throws a CeriosBuilderError that points at build()", () => {
		const error = captureError(() => JSON.stringify(new UserBuilder().id("1")));

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect(error.code).toBe("BUILDER_SERIALIZED");
		expect(error.message).toContain("build()");
		expect(error.message).toContain("buildPartial()");
		expect(error.missingFields).toEqual([]);
		expect(error.validationErrors).toEqual([]);
	});

	it("throws for a builder nested in the value, the forgotten-build() request body", () => {
		expect(captureError(() => JSON.stringify({ body: new PersonBuilder().name("Alice") })).code).toBe(
			"BUILDER_SERIALIZED",
		);
	});

	it("serialises the built object and buildPartial() as before", () => {
		const builder = new UserBuilder().id("1");

		expect(JSON.stringify(builder.build())).toBe('{"id":"1"}');
		expect(JSON.stringify(builder.buildPartial())).toBe('{"id":"1"}');
		expect(JSON.stringify(new PersonBuilder().name("Alice").build())).toBe('{"name":"Alice"}');
	});

	it("uses a toJSON the builder subclass declares itself", () => {
		class LoggedBuilder extends CeriosAutoBuilder<User>() {
			toJSON(): Partial<User> {
				return this.buildPartial();
			}
		}

		expect(JSON.stringify(new LoggedBuilder().id("1"))).toBe('{"id":"1"}');
	});

	it("leaves await, test framework printing and the toJSON setter name alone", async () => {
		const builder = new UserBuilder().id("1");

		await expect(Promise.resolve(builder)).resolves.toBe(builder);
		// Test frameworks do not call toJSON when they print a failure.
		expect(() => expect(builder).toEqual({ id: "2" })).toThrow(/deeply equal/);

		type WithToJSON = { toJSON: string };
		class OddBuilder extends CeriosAutoBuilder<WithToJSON>() {}
		expect(new OddBuilder().toJSONProp("x").build()).toEqual({ toJSON: "x" });
	});
});
