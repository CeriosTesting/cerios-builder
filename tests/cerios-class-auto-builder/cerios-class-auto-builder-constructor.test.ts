import { describe, expect, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

class Person {
	name!: string;
	age!: number;
	email?: string;

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

// Required fields and validators are declared once, in the subclass constructor.
// Before the options object existed there was no supported way to do this: the declared
// constructor accepted only `data`, and the second positional argument was ignored.
class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	constructor(data?: Partial<Person>) {
		super(data, {
			requiredFields: ["name", "age"],
			validators: [(p): boolean | string => (p.age !== undefined && p.age >= 18 ? true : "Age must be 18 or older")],
		});
	}

	static create(): PersonBuilder {
		return new PersonBuilder();
	}
}

describe("CeriosClassAutoBuilder - constructor options", () => {
	it("applies required fields passed through super()", () => {
		const builder = PersonBuilder.create().name("John");

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Missing required fields: age");
	});

	it("applies validators passed through super()", () => {
		const builder = PersonBuilder.create().name("John").age(16);

		expect(() => builder.build()).toThrow("Validation failed: Age must be 18 or older");
	});

	it("applies seed data passed through super()", () => {
		const builder = new PersonBuilder({ name: "Seeded" });

		expect(builder.buildPartial().name).toBe("Seeded");
	});

	it("carries required fields and validators through copy-on-write setters", () => {
		// Every setter re-creates the builder via the base class's internal constructor
		// path, which must not lose the options supplied by the subclass.
		const builder = PersonBuilder.create().name("John").email("j@x.io").age(16);

		expect(() => builder.build()).toThrow("Validation failed: Age must be 18 or older");
	});

	it("carries required fields and validators through clone()", () => {
		const builder = PersonBuilder.create().name("John").clone();

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Missing required fields: age");
	});

	it("rejects a class passed as the first argument, the 1.x positional shape", () => {
		// Removed in 2.0: the target class is given once, to the factory. Accepting it here
		// without its old meaning would land the class constructor in the data slot.
		const InternalShape = CeriosClassAutoBuilder(Person) as unknown as new (
			classConstructor: typeof Person,
			data: Partial<Person>,
		) => unknown;

		expect(() => new InternalShape(Person, { name: "Internal" })).toThrow(CeriosBuilderError);
	});

	it("accepts an exhaustive required-fields record instead of a path array", () => {
		class RecordBuilder extends CeriosClassAutoBuilder(Person) {
			constructor(data?: Partial<Person>) {
				// The record must name every required data property of Person; adding a new
				// required property to the class makes this line fail to compile.
				super(data, { requiredFields: { name: true, age: true } });
			}

			static create(): RecordBuilder {
				return new RecordBuilder();
			}
		}

		const builder = RecordBuilder.create().name("John");
		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Missing required fields: age");
	});
});
