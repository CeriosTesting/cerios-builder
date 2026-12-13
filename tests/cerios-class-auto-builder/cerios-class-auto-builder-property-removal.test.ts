import { describe, expect, expectTypeOf, it } from "vitest";

import { BuildableThis } from "../../src/auto-builder-core";
import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import {
	ClassBuilderWith,
	ClassBuilderWithout,
	InternalClassBrand,
	WritableDataProperties,
} from "../../src/cerios-class-builder";
import { MissingRequiredProperties, RemovedRequiredProperties } from "../../src/types";

class Person {
	name!: string;
	age!: number;
	email?: string;
	phone?: string;
	address?: { street: string; city: string };

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): PersonBuilder {
		return new PersonBuilder();
	}
}

class ConstructorRequiredBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): ConstructorRequiredBuilder {
		return new ConstructorRequiredBuilder(undefined, { requiredFields: ["name", "address.city"] });
	}
}

function captureError(fn: () => unknown): CeriosBuilderError {
	try {
		fn();
	} catch (error) {
		return error as CeriosBuilderError;
	}
	return expect.unreachable("should have thrown");
}

describe("CeriosClassAutoBuilder - removeOptionalProperty", () => {
	it("drops a previously set optional data property", () => {
		const builder = PersonBuilder.create().name("John").age(30).email("j@x.io").removeOptionalProperty("email");

		expect(builder.buildPartial()).toEqual({ name: "John", age: 30 });
	});

	it("returns a new builder, leaving the original intact", () => {
		const withEmail = PersonBuilder.create().name("John").email("j@x.io");
		const without = withEmail.removeOptionalProperty("email");

		expect(withEmail.buildPartial().email).toBe("j@x.io");
		expect(without.buildPartial().email).toBeUndefined();
	});

	it("preserves validators and required fields across the removal", () => {
		const builder = PersonBuilder.create()
			.setRequiredFields(["name", "age"])
			.addValidator((p) => (p.name === "" ? "Name must not be empty" : true))
			.name("John")
			.email("j@x.io")
			.removeOptionalProperty("email");

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Missing required fields: age");
	});
});

describe("CeriosClassAutoBuilder - removeRequiredProperty", () => {
	// The `this` type the validated build variants demand from a given builder.
	type BuildThis<B> = BuildableThis<B, InternalClassBrand<WritableDataProperties<Person>>>;

	// Builders are immutable, so every test can fork from the same complete builder.
	const complete = PersonBuilder.create().name("John").age(30).email("j@x.io");

	it("drops a previously set required data property", () => {
		const builder = complete.removeRequiredProperty("age");

		expect(builder.buildPartial()).toEqual({ name: "John", email: "j@x.io" });
		expect(builder.buildUnsafe()).toBeInstanceOf(Person);
		expect(complete.build().age).toBe(30);
	});

	it("blocks every compile-time-validated build variant and names the removed property", () => {
		const without = complete.removeRequiredProperty("age");

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"age">>();
		expect(() => {
			// @ts-expect-error - age was removed
			without.build();
			// @ts-expect-error - age was removed
			without.buildWithoutRuntimeValidation();
			// @ts-expect-error - age was removed
			without.buildFrozen();
			// @ts-expect-error - age was removed
			without.buildDeepFrozen();
			// @ts-expect-error - age was removed
			without.buildSealed();
			// @ts-expect-error - age was removed
			without.buildDeepSealed();
		}).not.toThrow(); // no runtime required fields are configured on this builder
	});

	it("only accepts required keys", () => {
		// @ts-expect-error - email is optional; use removeOptionalProperty
		complete.removeRequiredProperty("email");

		expect(complete.removeRequiredProperty("name").buildPartial().name).toBeUndefined();
	});

	it("preserves runtime required fields across the removal", () => {
		const builder = complete.setRequiredFields(["name", "age"]).removeRequiredProperty("name");

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Missing required fields: name");
	});
});

describe("CeriosClassAutoBuilder - ClassBuilderWithout", () => {
	type BuildThis<B> = BuildableThis<B, InternalClassBrand<WritableDataProperties<Person>>>;

	class RemovalBuilder extends CeriosClassAutoBuilder(Person) {
		static create(): RemovalBuilder {
			return new RemovalBuilder();
		}

		static createValid(): ClassBuilderWith<RemovalBuilder> {
			return RemovalBuilder.create().name("John").age(30).email("j@x.io").phone("555").address({
				street: "Main St",
				city: "Springfield",
			});
		}

		withoutName(): ClassBuilderWithout<this, "name", RemovalBuilder> {
			return this.removeRequiredProperty("name");
		}

		withoutNameAndAge(): ClassBuilderWithout<this, "name" | "age", RemovalBuilder> {
			// Chained inside the class body, where the chain is typed with only the last removal;
			// the annotation still accepts it and lists both keys to callers.
			return this.removeRequiredProperty("name").removeRequiredProperty("age");
		}

		withoutEmail(): ClassBuilderWithout<this, "email", RemovalBuilder> {
			return this.removeOptionalProperty("email");
		}

		withoutNameAndEmail(): ClassBuilderWithout<this, "name" | "email", RemovalBuilder> {
			return this.removeOptionalProperty("email").removeRequiredProperty("name");
		}

		// @ts-expect-error - "nickname" is not a property of Person
		withoutNickname(): ClassBuilderWithout<this, "nickname", RemovalBuilder> {
			return this;
		}
	}

	const valid = RemovalBuilder.createValid();

	it("describes exactly what removeRequiredProperty returns", () => {
		expectTypeOf<ClassBuilderWithout<RemovalBuilder, "name">>().toEqualTypeOf<
			RemovalBuilder & RemovedRequiredProperties<"name">
		>();
		expectTypeOf(valid.withoutName()).toEqualTypeOf(valid.removeRequiredProperty("name"));
	});

	it("blocks the checked build variants for a removed required data property", () => {
		const without = valid.withoutName();

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name">>();
		// @ts-expect-error - name was removed
		without.build();
		expect(without.buildUnsafe()).toBeInstanceOf(Person);
		expect(without.buildUnsafe().name).toBeUndefined();
	});

	it("lists every removed required data property", () => {
		const without = valid.withoutNameAndAge();

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name" | "age">>();
		expect(without.buildPartial()).toEqual({
			email: "j@x.io",
			phone: "555",
			address: { street: "Main St", city: "Springfield" },
		});
	});

	it("keeps an explicit key type argument working on removeRequiredProperty", () => {
		const without = valid.removeRequiredProperty<"name">("name");

		expectTypeOf(without).toEqualTypeOf<typeof valid & RemovedRequiredProperties<"name">>();
	});

	it("keeps build() available when only optional data properties are removed", () => {
		expectTypeOf(valid.withoutEmail()).toEqualTypeOf<typeof valid>();
		expect(valid.withoutEmail().build().email).toBeUndefined();
	});

	it("lists only the required data properties of a mixed removal", () => {
		const without = valid.withoutNameAndEmail();

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name">>();
		expect(without.buildPartial()).toEqual({
			age: 30,
			phone: "555",
			address: { street: "Main St", city: "Springfield" },
		});
	});
});

describe("CeriosClassAutoBuilder - clearOptionalProperties", () => {
	it("keeps root required properties and clears the rest", () => {
		const builder = PersonBuilder.create()
			.setRequiredFields(["name", "age"])
			.name("John")
			.age(30)
			.email("j@x.io")
			.phone("555")
			.clearOptionalProperties();

		expect(builder.buildPartial()).toEqual({ name: "John", age: 30 });
	});

	// "Required" means the configured required fields: types do not exist at runtime. Without
	// them the call would clear everything while build() still compiles, so it refuses.
	it("throws when no required fields are configured", () => {
		const builder = PersonBuilder.create().name("John").age(30).email("j@x.io");

		const error = captureError(() => builder.clearOptionalProperties());
		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect(error.code).toBe("REQUIRED_FIELDS_NOT_CONFIGURED");
		expect(error.message).toContain("clearOptionalProperties()");
		expect(error.message).toContain("setRequiredFields()");
		expect(error.missingFields).toEqual([]);
		expect(error.validationErrors).toEqual([]);
	});

	it("clears everything when the required fields are configured as an empty list", () => {
		const builder = PersonBuilder.create().setRequiredFields([]).name("John").email("j@x.io").clearOptionalProperties();

		expect(builder.buildPartial()).toEqual({});
	});

	it("keeps the configured required fields through later setters and removals", () => {
		const builder = PersonBuilder.create()
			.setRequiredFields(["name"])
			.name("John")
			.email("j@x.io")
			.removeOptionalProperty("email")
			.age(30)
			.clone()
			.clearOptionalProperties();

		expect(builder.buildPartial()).toEqual({ name: "John" });
	});

	// A required path may point inside a nested object. The root has to survive, otherwise
	// the required leaf is destroyed by the very call that is meant to preserve it.
	it("preserves the root object of a nested required path", () => {
		const builder = PersonBuilder.create()
			.setRequiredFields(["name", "address.city"])
			.name("John")
			.address({ street: "Main St", city: "Springfield" })
			.email("j@x.io")
			.clearOptionalProperties();

		expect(builder.buildPartial()).toEqual({
			name: "John",
			address: { street: "Main St", city: "Springfield" },
		});
	});

	it("preserves a nested required root supplied through the constructor options", () => {
		const builder = ConstructorRequiredBuilder.create()
			.name("John")
			.address({ street: "Main St", city: "Springfield" })
			.email("j@x.io")
			.clearOptionalProperties();

		expect(builder.buildPartial().address?.city).toBe("Springfield");
	});

	it("still satisfies runtime validation of a nested required path afterwards", () => {
		const builder = PersonBuilder.create()
			.setRequiredFields(["name", "address.city"])
			.name("John")
			.address({ street: "Main St", city: "Springfield" })
			.email("j@x.io")
			.clearOptionalProperties();

		expect(() => builder.buildWithoutCompileTimeValidation()).not.toThrow();
	});
});
