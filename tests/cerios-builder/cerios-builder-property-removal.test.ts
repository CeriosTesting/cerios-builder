import { describe, expect, it } from "vitest";

import { BuilderStep, BuilderWithout, CeriosBuilder } from "../../src/cerios-builder";

interface Person {
	name: string;
	age: number;
	email?: string;
	phone?: string;
	address?: string;
}

class PersonBuilder extends CeriosBuilder<Person> {
	constructor(
		data: Partial<Person> = {},
		requiredFields?: ReadonlyArray<keyof Person>,
		validators?: Array<(obj: Partial<Person>) => boolean | string>,
	) {
		super(data, requiredFields, validators);
	}

	static requiredTemplate = ["name", "age"] as const;

	setName(value: string): BuilderStep<this, Person, "name"> {
		return this.setProperty("name", value);
	}

	setAge(value: number): BuilderStep<this, Person, "age"> {
		return this.setProperty("age", value);
	}

	setEmail(value: string): BuilderStep<this, Person, "email"> {
		return this.setProperty("email", value);
	}

	setPhone(value: string): BuilderStep<this, Person, "phone"> {
		return this.setProperty("phone", value);
	}

	setAddress(value: string): BuilderStep<this, Person, "address"> {
		return this.setProperty("address", value);
	}

	removeEmail(): this {
		return this.removeOptionalProperty("email");
	}

	removePhone(): this {
		return this.removeOptionalProperty("phone");
	}

	removeAddress(): this {
		return this.removeOptionalProperty("address");
	}
}

class ConstructorRequiredPersonBuilder extends CeriosBuilder<Person> {
	constructor(
		data: Partial<Person> = {},
		requiredFields: ReadonlyArray<"name" | "age"> = ["name", "age"],
		validators?: Array<(obj: Partial<Person>) => boolean | string>,
	) {
		super(data, requiredFields, validators);
	}

	setName(value: string): BuilderStep<this, Person, "name"> {
		return this.setProperty("name", value);
	}

	setAge(value: number): BuilderStep<this, Person, "age"> {
		return this.setProperty("age", value);
	}

	setEmail(value: string): BuilderStep<this, Person, "email"> {
		return this.setProperty("email", value);
	}
}

describe("CeriosBuilder - Property Removal", () => {
	describe("removeOptionalProperty()", () => {
		it("should remove an optional property", () => {
			const builder = new PersonBuilder()
				.setName("John")
				.setAge(30)
				.setEmail("john@example.com")
				.setPhone("555-1234")
				.removeEmail();

			const person = builder.buildUnsafe();

			expect(person.name).toBe("John");
			expect(person.age).toBe(30);
			expect(person.email).toBeUndefined();
			expect(person.phone).toBe("555-1234");
		});

		it("should maintain immutability when removing property", () => {
			const builder1 = new PersonBuilder().setName("John").setAge(30).setEmail("john@example.com");

			const builder2 = builder1.removeEmail();

			const person1 = builder1.buildUnsafe();
			const person2 = builder2.buildUnsafe();

			expect(person1.email).toBe("john@example.com");
			expect(person2.email).toBeUndefined();
		});

		it("should handle removing non-existent property gracefully", () => {
			const builder = new PersonBuilder().setName("John").setAge(30).removeEmail(); // email was never set

			const person = builder.buildUnsafe();

			expect(person.name).toBe("John");
			expect(person.age).toBe(30);
			expect(person.email).toBeUndefined();
		});

		it("should allow chaining multiple removals", () => {
			const builder = new PersonBuilder()
				.setName("John")
				.setAge(30)
				.setEmail("john@example.com")
				.setPhone("555-1234")
				.setAddress("123 Main St")
				.removeEmail()
				.removePhone();

			const person = builder.buildUnsafe();

			expect(person.name).toBe("John");
			expect(person.age).toBe(30);
			expect(person.email).toBeUndefined();
			expect(person.phone).toBeUndefined();
			expect(person.address).toBe("123 Main St");
		});

		it("should preserve validators when removing property", () => {
			const builder = new PersonBuilder()
				.setName("John")
				.setAge(15)
				.setEmail("john@example.com")
				.addValidator((obj) => (obj.age !== undefined && obj.age >= 18) || "Age must be 18 or older")
				.removeEmail();

			expect(() => builder.build()).toThrow("Age must be 18 or older");
		});
	});

	describe("removeRequiredProperty()", () => {
		it("should remove a required property, leaving the original intact", () => {
			const original = new PersonBuilder().setName("John").setAge(30).setEmail("john@example.com");
			const without = original.removeRequiredProperty("name");

			expect(without.buildPartial()).toEqual({ age: 30, email: "john@example.com" });
			expect(original.build().name).toBe("John");
		});

		it("should block the compile-time-validated build variants", () => {
			const without = new PersonBuilder().setName("John").setAge(30).removeRequiredProperty("age");

			// @ts-expect-error - age was removed
			expect(() => without.build()).toThrow("Missing required fields: age");
			// @ts-expect-error - age was removed
			expect(() => without.buildFrozen()).toThrow("Missing required fields: age");
			// @ts-expect-error - age was removed
			expect(without.buildWithoutRuntimeValidation()).toEqual({ name: "John" });

			expect(without.buildUnsafe()).toEqual({ name: "John" });
			expect(() => without.buildWithoutCompileTimeValidation()).toThrow("Missing required fields: age");
		});

		it("should only accept required keys", () => {
			const builder = new PersonBuilder().setName("John").setAge(30).setEmail("john@example.com");

			// @ts-expect-error - email is optional; use removeOptionalProperty
			builder.removeRequiredProperty("email");

			expect(builder.removeRequiredProperty("name").buildPartial().name).toBeUndefined();
		});
	});

	describe("clearOptionalProperties()", () => {
		it("should remove all optional properties", () => {
			const builder = new PersonBuilder()
				.setName("John")
				.setAge(30)
				.setEmail("john@example.com")
				.setPhone("555-1234")
				.setAddress("123 Main St")
				.clearOptionalProperties();

			const person = builder.buildUnsafe();

			expect(person.name).toBe("John");
			expect(person.age).toBe(30);
			expect(person.email).toBeUndefined();
			expect(person.phone).toBeUndefined();
			expect(person.address).toBeUndefined();
		});

		it("should keep required properties when clearing optionals", () => {
			const builder = new PersonBuilder()
				.setName("Jane")
				.setAge(25)
				.setEmail("jane@example.com")
				.clearOptionalProperties();

			const person = builder.build();

			expect(person.name).toBe("Jane");
			expect(person.age).toBe(25);
		});

		it("should maintain immutability when clearing properties", () => {
			const builder1 = new PersonBuilder().setName("John").setAge(30).setEmail("john@example.com").setPhone("555-1234");

			const builder2 = builder1.clearOptionalProperties();

			const person1 = builder1.buildUnsafe();
			const person2 = builder2.buildUnsafe();

			expect(person1.email).toBe("john@example.com");
			expect(person1.phone).toBe("555-1234");
			expect(person2.email).toBeUndefined();
			expect(person2.phone).toBeUndefined();
		});

		it("should work when no optional properties are set", () => {
			const builder = new PersonBuilder().setName("John").setAge(30).clearOptionalProperties();

			const person = builder.build();

			expect(person.name).toBe("John");
			expect(person.age).toBe(30);
		});

		it("should preserve validators when clearing properties", () => {
			const builder = new PersonBuilder()
				.setName("John")
				.setAge(15)
				.setEmail("john@example.com")
				.addValidator((obj) => (obj.age !== undefined && obj.age >= 18) || "Age must be 18 or older")
				.clearOptionalProperties();

			expect(() => builder.build()).toThrow("Age must be 18 or older");
		});

		it("should allow setting optional properties after clearing", () => {
			const builder = new PersonBuilder()
				.setName("John")
				.setAge(30)
				.setEmail("old@example.com")
				.setPhone("555-1234")
				.clearOptionalProperties()
				.setEmail("new@example.com");

			const person = builder.buildUnsafe();

			expect(person.email).toBe("new@example.com");
			expect(person.phone).toBeUndefined();
		});

		it("should preserve constructor-defined required fields", () => {
			const builder = new ConstructorRequiredPersonBuilder()
				.setName("John")
				.setAge(30)
				.setEmail("john@example.com")
				.clearOptionalProperties();

			const person = builder.build();

			expect(person.name).toBe("John");
			expect(person.age).toBe(30);
			expect(person.email).toBeUndefined();
		});
	});
});

describe("CeriosBuilder - BuilderWithout", () => {
	class RemovalBuilder extends PersonBuilder {
		withoutName(): BuilderWithout<this, "name", RemovalBuilder> {
			return this.removeRequiredProperty("name");
		}

		withoutEmail(): BuilderWithout<this, "email", RemovalBuilder> {
			return this.removeOptionalProperty("email");
		}

		withoutNameAndAge(): BuilderWithout<this, "name" | "age", RemovalBuilder> {
			return this.removeRequiredProperty("name").removeRequiredProperty("age");
		}
	}

	const valid = new RemovalBuilder().setName("John").setAge(30).setEmail("j@x.io");

	it("annotates a method that removes a required property", () => {
		const without = valid.withoutName();

		// @ts-expect-error - name was removed
		expect(() => without.build()).toThrow("Missing required fields: name");
		expect(without.buildUnsafe()).toEqual({ age: 30, email: "j@x.io" });
	});

	it("keeps build() available when only an optional property is removed", () => {
		expect(valid.withoutEmail().build()).toEqual({ name: "John", age: 30 });
	});

	it("keeps every removal of a chain inside a method", () => {
		const without = valid.withoutNameAndAge();

		// @ts-expect-error - name and age were removed
		expect(() => without.build()).toThrow("Missing required fields");
		expect(without.buildUnsafe()).toEqual({ email: "j@x.io" });
	});
});
