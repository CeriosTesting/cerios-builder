import { describe, expect, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

type User = {
	id: string;
	name: string;
	age?: number;
};

class Person {
	id!: string;
	name!: string;

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class UserBuilder extends CeriosAutoBuilder<User>() {
	static create(): UserBuilder {
		return new UserBuilder({}, { requiredFields: ["id", "name"] });
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): PersonBuilder {
		return new PersonBuilder(undefined, { requiredFields: ["id", "name"] });
	}
}

function captureError(fn: () => unknown): unknown {
	try {
		fn();
	} catch (error) {
		return error;
	}
	return expect.unreachable("should have thrown");
}

describe("CeriosBuilderError", () => {
	it("carries the missing fields as data, not just in the message", () => {
		const error = captureError(() => UserBuilder.create().id("1").buildWithoutCompileTimeValidation());

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect((error as CeriosBuilderError).missingFields).toEqual(["name"]);
		expect((error as CeriosBuilderError).validationErrors).toEqual([]);
	});

	it("carries validator failures as data", () => {
		const error = captureError(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(() => "too short")
				.buildWithoutCompileTimeValidation(),
		);

		expect((error as CeriosBuilderError).validationErrors).toEqual(["too short"]);
		expect((error as CeriosBuilderError).missingFields).toEqual([]);
	});

	it("is still an Error, so existing catch blocks keep working", () => {
		expect(() => UserBuilder.create().buildWithoutCompileTimeValidation()).toThrow(Error);
	});

	it("names the build variant that was actually called", () => {
		const incomplete = UserBuilder.create().id("1");
		const unsafe = incomplete as unknown as { buildDeepSealed: () => User };

		// This used to advise "before calling build." no matter which variant threw.
		expect(() => unsafe.buildDeepSealed()).toThrow("before calling buildDeepSealed.");
	});

	it("reports the same way from the class auto builder", () => {
		const error = captureError(() => PersonBuilder.create().id("1").buildWithoutCompileTimeValidation());

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect((error as CeriosBuilderError).missingFields).toEqual(["name"]);
	});
});

describe("validator result handling", () => {
	it("identifies which validator returned false", () => {
		const builder = UserBuilder.create()
			.id("1")
			.name("n")
			.addValidator(function tooYoung() {
				return false;
			})
			.addValidator(function tooOld() {
				return false;
			});

		// Previously this was "Validation failed: Validation failed; Validation failed" -
		// three failing validators were indistinguishable.
		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("tooYoung");
		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("tooOld");
	});

	it("falls back to the index for an anonymous validator", () => {
		const builder = UserBuilder.create()
			.id("1")
			.name("n")
			.addValidator(() => false);

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Validator #0");
	});

	it("treats a validator returning undefined as a failure, not a pass", () => {
		// Forgetting to return is easy; silently accepting invalid data is the worse outcome.
		const builder = UserBuilder.create()
			.id("1")
			.name("n")
			.addValidator(() => undefined as unknown as boolean);

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("expected true, false, or a non-empty");
	});

	it("treats an empty-string return as a failure rather than an empty message", () => {
		const builder = UserBuilder.create()
			.id("1")
			.name("n")
			.addValidator(() => "");

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("an empty string");
	});

	it("still passes on true and still reports a string message verbatim", () => {
		expect(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(() => true)
				.buildWithoutCompileTimeValidation(),
		).not.toThrow();

		expect(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(() => "custom message")
				.buildWithoutCompileTimeValidation(),
		).toThrow("Validation failed: custom message");
	});
});

describe("plain-language hints in error messages", () => {
	it("suggests buildUnsafe/buildPartial for missing fields, keeping the original text first", () => {
		const error = captureError(() => UserBuilder.create().buildWithoutCompileTimeValidation()) as CeriosBuilderError;

		expect(error.message).toBe(
			"Missing required fields: id, name. Please set these fields before calling buildWithoutCompileTimeValidation. " +
				"If an incomplete object is intended (e.g. a negative test), use buildUnsafe() or buildPartial().",
		);
		// The structured data carries no hint text.
		expect(error.missingFields).toEqual(["id", "name"]);
		expect(error.validationErrors).toEqual([]);
	});

	it("gives the same hint from the class auto builder", () => {
		const error = captureError(() =>
			PersonBuilder.create().id("1").buildWithoutCompileTimeValidation(),
		) as CeriosBuilderError;

		expect(error.message).toContain("Missing required fields: name. Please set these fields before calling");
		expect(error.message).toContain("use buildUnsafe() or buildPartial()");
	});

	it("suggests returning a message when a validator returns false, but only in the message", () => {
		const error = captureError(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(function isAdult() {
					return false;
				})
				.buildWithoutCompileTimeValidation(),
		) as CeriosBuilderError;

		expect(error.message).toBe(
			"Validation failed: Validator #0 (isAdult) returned false. " +
				"Tip: return an error message string instead of false to explain what is wrong.",
		);
		expect(error.validationErrors).toEqual(["Validator #0 (isAdult) returned false"]);
	});

	it("adds no tip when every failing validator already explains itself", () => {
		const error = captureError(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(() => "Age must be 18 or older")
				.buildWithoutCompileTimeValidation(),
		) as CeriosBuilderError;

		expect(error.message).toBe("Validation failed: Age must be 18 or older");
	});
});

describe("every library error is a CeriosBuilderError with a code", () => {
	class Account {
		first!: string;

		constructor(data?: Partial<Account>) {
			if (data) {
				Object.assign(this, data);
			}
		}

		get label(): string {
			return this.first;
		}
	}

	it("names a missing field and a failed validator", () => {
		const missing = captureError(() => UserBuilder.create().id("1").buildWithoutCompileTimeValidation());
		const failed = captureError(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(() => "no")
				.build(),
		);

		expect((missing as CeriosBuilderError).code).toBe("MISSING_REQUIRED_FIELDS");
		expect((failed as CeriosBuilderError).code).toBe("VALIDATION_FAILED");
	});

	it("names invalid constructor options, on both builders", () => {
		const objectBuilder = captureError(
			() => new (UserBuilder as never as new (d: object, i: object) => unknown)({}, { name: true }),
		);
		const classBuilder = captureError(
			() => new (PersonBuilder as never as new (d: object, i: object) => unknown)({}, { name: true }),
		);

		for (const error of [objectBuilder, classBuilder]) {
			expect(error).toBeInstanceOf(CeriosBuilderError);
			expect((error as CeriosBuilderError).code).toBe("INVALID_OPTIONS");
			expect((error as CeriosBuilderError).message).toContain("Invalid builder options");
		}
	});

	it("names an unsafe property key", () => {
		const builder = UserBuilder.create() as unknown as { setProperty(key: string, value: unknown): unknown };

		const error = captureError(() => builder.setProperty("__proto__", { polluted: true }));

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect((error as CeriosBuilderError).code).toBe("UNSAFE_PROPERTY_KEY");
		expect((error as CeriosBuilderError).message).toContain("Unsafe property key");
	});

	it("names a getter-only accessor that was written", () => {
		class AccountBuilder extends CeriosClassAutoBuilder(Account) {}
		const builder = new AccountBuilder() as unknown as Record<string, (value: unknown) => unknown>;

		const error = captureError(() => builder.label("x"));

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect((error as CeriosBuilderError).code).toBe("READ_ONLY_ACCESSOR");
	});

	it("derives the code from the fields when it is constructed with three arguments, as before", () => {
		expect(new CeriosBuilderError("m", ["id"], []).code).toBe("MISSING_REQUIRED_FIELDS");
		expect(new CeriosBuilderError("m", [], ["bad"]).code).toBe("VALIDATION_FAILED");
		expect("cause" in new CeriosBuilderError("m", [], ["bad"])).toBe(false);
	});

	it("takes a code and a cause as a fourth argument", () => {
		const cause = new TypeError("inner");
		const error = new CeriosBuilderError("m", [], [], { code: "INVALID_OPTIONS", cause });

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.cause).toBe(cause);
	});
});

describe("a validator that throws", () => {
	it("is reported as a failed validation, with the thrown error as the cause", () => {
		const thrown = new TypeError("Cannot read properties of undefined (reading 'includes')");
		const error = captureError(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(function hasEmail() {
					throw thrown;
				})
				.build(),
		) as CeriosBuilderError;

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect(error.code).toBe("VALIDATION_FAILED");
		expect(error.validationErrors).toEqual([
			"Validator #0 (hasEmail) threw: Cannot read properties of undefined (reading 'includes')",
		]);
		expect(error.message).toBe(
			"Validation failed: Validator #0 (hasEmail) threw: Cannot read properties of undefined (reading 'includes')",
		);
		expect(error.cause).toBe(thrown);
	});

	it("does not stop the other validators from running", () => {
		const error = captureError(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(() => {
					throw new Error("first");
				})
				.addValidator(() => "second")
				.addValidator(() => {
					throw new Error("third");
				})
				.build(),
		) as CeriosBuilderError;

		expect(error.validationErrors).toEqual(["Validator #0 threw: first", "second", "Validator #2 threw: third"]);
		expect((error.cause as Error).message).toBe("first");
	});

	it("reports a thrown value that is not an Error", () => {
		const error = captureError(() =>
			UserBuilder.create()
				.id("1")
				.name("n")
				.addValidator(() => {
					// oxlint-disable-next-line no-throw-literal -- a validator may throw anything
					throw "plain text";
				})
				.build(),
		) as CeriosBuilderError;

		expect(error.validationErrors).toEqual(["Validator #0 threw: plain text"]);
		expect(error.cause).toBe("plain text");
	});

	it("is reported the same way from a class builder's validators and instance validators", () => {
		const onValues = captureError(() =>
			PersonBuilder.create()
				.id("1")
				.name("n")
				.addValidator(() => {
					throw new RangeError("values");
				})
				.build(),
		) as CeriosBuilderError;
		const onInstance = captureError(() =>
			PersonBuilder.create()
				.id("1")
				.name("n")
				.addInstanceValidator(() => {
					throw new RangeError("instance");
				})
				.build(),
		) as CeriosBuilderError;

		expect(onValues.code).toBe("VALIDATION_FAILED");
		expect(onValues.validationErrors).toEqual(["Validator #0 threw: values"]);
		expect(onValues.cause).toBeInstanceOf(RangeError);
		expect(onInstance.code).toBe("VALIDATION_FAILED");
		expect(onInstance.validationErrors).toEqual(["Validator #0 threw: instance"]);
		expect(onInstance.cause).toBeInstanceOf(RangeError);
	});
});
