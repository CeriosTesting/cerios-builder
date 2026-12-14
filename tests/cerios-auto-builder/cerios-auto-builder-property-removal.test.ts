import { describe, expect, expectTypeOf, it } from "vitest";

import { BuildableThis } from "../../src/auto-builder-core";
import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { BuilderWith, BuilderWithout, InternalBuilderBrand } from "../../src/cerios-builder";
import { MissingRequiredProperties, RemovedRequiredProperties, RequiredKeys } from "../../src/types";

type Person = {
	name: string;
	age: number;
	email?: string;
	phone?: string;
	address?: { street: string; city: string };
};

class PersonBuilder extends CeriosAutoBuilder<Person>() {
	static create(): PersonBuilder {
		return new PersonBuilder({});
	}
}

class ConstructorRequiredBuilder extends CeriosAutoBuilder<Person>() {
	static create(): ConstructorRequiredBuilder {
		return new ConstructorRequiredBuilder({}, { requiredFields: ["name", "address.city"] });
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

describe("CeriosAutoBuilder - removeOptionalProperty", () => {
	it("drops a previously set optional property", () => {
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

describe("CeriosAutoBuilder - removeRequiredProperty", () => {
	// The `this` type the validated build variants demand from a given builder.
	type BuildThis<B> = BuildableThis<B, InternalBuilderBrand<Person>>;

	// Builders are immutable, so every test can fork from the same complete builder.
	const complete = PersonBuilder.create().name("John").age(30).email("j@x.io");

	it("drops a previously set required property", () => {
		const builder = complete.removeRequiredProperty("name");

		expect(builder.buildPartial()).toEqual({ age: 30, email: "j@x.io" });
		expect(builder.buildUnsafe()).toEqual({ age: 30, email: "j@x.io" });
	});

	it("returns a new builder, leaving the original intact and buildable", () => {
		const original = complete;
		const without = original.removeRequiredProperty("name");

		expect(without.buildPartial().name).toBeUndefined();
		expect(original.build()).toEqual({ name: "John", age: 30, email: "j@x.io" });
	});

	it("blocks every compile-time-validated build variant", () => {
		const without = complete.removeRequiredProperty("name");

		expect(() => {
			// @ts-expect-error - name was removed
			without.build();
			// @ts-expect-error - name was removed
			without.buildWithoutRuntimeValidation();
			// @ts-expect-error - name was removed
			without.buildFrozen();
			// @ts-expect-error - name was removed
			without.buildDeepFrozen();
			// @ts-expect-error - name was removed
			without.buildSealed();
			// @ts-expect-error - name was removed
			without.buildDeepSealed();
		}).not.toThrow(); // no runtime required fields are configured on this builder
	});

	it("names the removed properties in the build error", () => {
		const one = complete.removeRequiredProperty("name");
		const two = complete.removeRequiredProperty("name").removeRequiredProperty("age");

		expectTypeOf<BuildThis<typeof one>>().toEqualTypeOf<MissingRequiredProperties<"name">>();
		expectTypeOf<BuildThis<typeof two>>().toEqualTypeOf<MissingRequiredProperties<"name" | "age">>();
		expect(two.buildPartial()).toEqual({ email: "j@x.io" });
	});

	it("keeps the removal on the builder even if the property is set again; fork from earlier instead", () => {
		const original = complete;
		const reSet = original.removeRequiredProperty("name").name("Jane");

		// @ts-expect-error - the compile-time tracking cannot forget a removal
		reSet.build();
		expect(reSet.buildUnsafe().name).toBe("Jane");

		// Builders are immutable: the builder from before the removal still builds.
		expect(original.name("Jane").build().name).toBe("Jane");
	});

	it("only accepts required keys", () => {
		// @ts-expect-error - email is optional; use removeOptionalProperty
		complete.removeRequiredProperty("email");
		// @ts-expect-error - name is required; use removeRequiredProperty
		complete.removeOptionalProperty("name");

		expect(complete.removeOptionalProperty("email").build().email).toBeUndefined();
	});

	it("keeps validators, required fields, and the removal across clone()", () => {
		const builder = PersonBuilder.create()
			.setRequiredFields(["name", "age"])
			.name("John")
			.age(30)
			.removeRequiredProperty("name")
			.clone();

		// @ts-expect-error - clone() carries the removal
		expect(() => builder.build()).toThrow("Missing required fields: name");
		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Missing required fields: name");
	});
});

describe("CeriosAutoBuilder - BuilderWithout", () => {
	type BuildThis<B> = BuildableThis<B, InternalBuilderBrand<Person>>;

	class RemovalBuilder extends CeriosAutoBuilder<Person>() {
		static create(): RemovalBuilder {
			return new RemovalBuilder({});
		}

		static createValid(): BuilderWith<RemovalBuilder> {
			return RemovalBuilder.create().name("John").age(30).email("j@x.io").phone("555").address({
				street: "Main St",
				city: "Springfield",
			});
		}

		withoutName(): BuilderWithout<this, "name", RemovalBuilder> {
			return this.removeRequiredProperty("name");
		}

		withoutNameAndAge(): BuilderWithout<this, "name" | "age", RemovalBuilder> {
			// Chained inside the class body, where the chain is typed with only the last removal;
			// the annotation still accepts it and lists both keys to callers.
			return this.removeRequiredProperty("name").removeRequiredProperty("age");
		}

		withoutEmail(): BuilderWithout<this, "email", RemovalBuilder> {
			return this.removeOptionalProperty("email");
		}

		withoutNameAndEmail(): BuilderWithout<this, "name" | "email", RemovalBuilder> {
			return this.removeOptionalProperty("email").removeRequiredProperty("name");
		}

		// @ts-expect-error - "nickname" is not a property of Person
		withoutNickname(): BuilderWithout<this, "nickname", RemovalBuilder> {
			return this;
		}
	}

	const valid = RemovalBuilder.createValid();

	it("describes exactly what removeRequiredProperty returns", () => {
		expectTypeOf<BuilderWithout<RemovalBuilder, "name">>().toEqualTypeOf<
			RemovalBuilder & RemovedRequiredProperties<"name">
		>();
		expectTypeOf(valid.withoutName()).toEqualTypeOf(valid.removeRequiredProperty("name"));
	});

	it("blocks the checked build variants for a removed required key", () => {
		const without = valid.withoutName();

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name">>();
		// @ts-expect-error - name was removed
		without.build();
		expect(without.buildUnsafe()).not.toHaveProperty("name");
	});

	it("lists every removed required key", () => {
		const without = valid.withoutNameAndAge();

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name" | "age">>();
		expect(without.buildPartial()).not.toHaveProperty("name");
		expect(without.buildPartial()).not.toHaveProperty("age");
	});

	it("keeps an explicit key type argument working on removeRequiredProperty", () => {
		const without = valid.removeRequiredProperty<"name">("name");

		expectTypeOf(without).toEqualTypeOf<typeof valid & RemovedRequiredProperties<"name">>();
		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name">>();
	});

	it("keeps build() available when only optional keys are removed", () => {
		const built = valid.withoutEmail().build();

		expectTypeOf(valid.withoutEmail()).toEqualTypeOf<typeof valid>();
		expect(built.email).toBeUndefined();
	});

	it("lists only the required keys of a mixed removal", () => {
		const without = valid.withoutNameAndEmail();

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name">>();
		expect(without.buildPartial()).toEqual({
			age: 30,
			phone: "555",
			address: { street: "Main St", city: "Springfield" },
		});
	});

	it("keeps what was set earlier in the chain", () => {
		const reAdded = RemovalBuilder.create().name("John").age(30).withoutEmail();

		expect(reAdded.build()).toEqual({ name: "John", age: 30 });
		// @ts-expect-error - age is still missing; `this` keeps the chain's brand, nothing more
		RemovalBuilder.create().name("John").withoutEmail().build();
	});

	it("leaves the removal method signatures unchanged, so existing overrides keep compiling", () => {
		// Overrides written against the 1.8.0 signatures. If these stop compiling, the change
		// breaks consumers who override the removal methods.
		class OverridingBuilder extends CeriosAutoBuilder<Person>() {
			override removeRequiredProperty<K extends RequiredKeys<Person>>(key: K): this & RemovedRequiredProperties<K> {
				return super.removeRequiredProperty(key);
			}

			override clearOptionalProperties(): this {
				return super.clearOptionalProperties();
			}
		}

		const builder = new OverridingBuilder({ name: "John", age: 30, email: "j@x.io" }, { requiredFields: [] });

		expect(builder.removeRequiredProperty("name").buildPartial()).toEqual({ age: 30, email: "j@x.io" });
		expect(builder.clearOptionalProperties().buildPartial()).toEqual({});
	});
});

describe("CeriosAutoBuilder - clearOptionalProperties", () => {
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

	it("keeps a complete object buildable when the required fields are configured", () => {
		const built = PersonBuilder.create()
			.setRequiredFields({ name: true, age: true })
			.name("John")
			.age(30)
			.email("j@x.io")
			.clearOptionalProperties()
			.build();

		expect(built).toEqual({ name: "John", age: 30 });
	});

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
