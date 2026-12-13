import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// Loaded at run time, not imported: @types/node needs TypeScript 5.6, and the project is also
// compiled with TypeScript 5.4.
const nodeProcess = (globalThis as unknown as { process: { getBuiltinModule(id: string): unknown } }).process;
const { inspect } = nodeProcess.getBuiltinModule("node:util") as { inspect(this: void, value: unknown): string };
const assert = nodeProcess.getBuiltinModule("node:assert/strict") as {
	deepStrictEqual(actual: unknown, expected: unknown): void;
};

// What a builder holds is visible from outside: to deep equality, to test matchers and to
// console.log. A builder nested in another builder's values stays that builder.

interface Customer {
	name: string;
	tier?: string;
}

interface Order {
	id: string;
	customer: Customer;
}

class CustomerBuilder extends CeriosAutoBuilder<Customer>() {
	static create(): CustomerBuilder {
		return new CustomerBuilder();
	}
}

class OrderBuilder extends CeriosAutoBuilder<Order>() {
	static create(): OrderBuilder {
		return new OrderBuilder();
	}
}

class Person {
	name!: string;
	age?: number;

	constructor(data?: Partial<Person>) {
		Object.assign(this, data);
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): PersonBuilder {
		return new PersonBuilder();
	}
}

class Team {
	lead!: Person;

	constructor(data?: Partial<Team>) {
		Object.assign(this, data);
	}
}

class TeamBuilder extends CeriosClassAutoBuilder(Team) {}

/** A builder where the type says a built value belongs: a forgotten `.build()`. */
function forgottenBuild<V>(builder: unknown): V {
	return builder as V;
}

describe("a builder nested in another builder's values (a forgotten .build())", () => {
	it("stays the builder, so its values are not lost", () => {
		const customer = CustomerBuilder.create().name("Alice");
		const order = OrderBuilder.create().id("o1").customer(forgottenBuild(customer)).build();

		expect(order.customer).toBe(customer);
		expect((order.customer as unknown as CustomerBuilder).buildPartial()).toEqual({ name: "Alice" });
	});

	it("makes JSON.stringify of the built object throw BUILDER_SERIALIZED", () => {
		const order = OrderBuilder.create()
			.id("o1")
			.customer(forgottenBuild(CustomerBuilder.create().name("Alice")))
			.build();

		expect(() => JSON.stringify(order)).toThrow(expect.objectContaining({ code: "BUILDER_SERIALIZED" }));
	});

	it("does the same for seed data, clone() and class builders", () => {
		const customer = CustomerBuilder.create().name("Alice");
		const seeded = new OrderBuilder({ id: "o1", customer: forgottenBuild(customer) });
		const team = new TeamBuilder().lead(forgottenBuild(PersonBuilder.create().name("Bo"))).build();

		expect(seeded.buildPartial().customer).toBe(customer);
		expect(seeded.clone().buildPartial().customer).toBe(customer);
		expect(() => JSON.stringify(team)).toThrow(expect.objectContaining({ code: "BUILDER_SERIALIZED" }));
	});

	it("is left as it is by buildDeepFrozen(), so it keeps working", () => {
		const customer = CustomerBuilder.create().name("Alice");
		const order = OrderBuilder.create().id("o1").customer(forgottenBuild(customer)).buildDeepFrozen();

		expect(Object.isFrozen(order)).toBe(true);
		expect(Object.isFrozen(customer)).toBe(false);
		expect(customer.tier("gold").buildPartial()).toEqual({ name: "Alice", tier: "gold" });
	});
});

describe("deep equality of builders", () => {
	it("tells builders with different values apart, in Vitest", () => {
		expect(CustomerBuilder.create().name("Alice")).not.toEqual(CustomerBuilder.create().name("Bob"));
		expect(PersonBuilder.create().name("Alice")).not.toStrictEqual(PersonBuilder.create().name("Bob"));
		expect(CustomerBuilder.create().name("Alice")).toEqual(CustomerBuilder.create().name("Alice"));
		expect(PersonBuilder.create().name("Alice")).toStrictEqual(PersonBuilder.create().name("Alice"));
	});

	it("tells builders with different values apart, in node:assert", () => {
		expect(() =>
			assert.deepStrictEqual(CustomerBuilder.create().name("A"), CustomerBuilder.create().name("B")),
		).toThrow("strictly deep-equal");
		assert.deepStrictEqual(CustomerBuilder.create().name("A"), CustomerBuilder.create().name("A"));
	});

	it("never equals a plain object, also inside toMatchObject", () => {
		const builder = CustomerBuilder.create().name("Alice");

		expect({ name: "Alice" }).not.toEqual(builder);
		expect(builder).not.toEqual({ name: "Alice" });
		expect({ customer: { name: "Bob" } }).not.toMatchObject({ customer: builder });
		expect({ name: "Bob" }).not.toMatchObject(builder);
		expect([{ name: "Alice" }]).not.toContainEqual(builder);
	});

	it("is compared structurally with another matcher, so expect.any(Builder) does not match it", () => {
		// Both values are matchers, so the framework calls neither. Documented as a limitation.
		expect(CustomerBuilder.create()).not.toEqual(expect.any(CustomerBuilder));
		expect(CustomerBuilder.create()).toBeInstanceOf(CustomerBuilder);
	});

	it("compares builders after every copy-on-write, including a frozen one", () => {
		const frozen = Object.freeze(CustomerBuilder.create().name("Alice"));

		expect(frozen.tier("gold")).toEqual(CustomerBuilder.create().name("Alice").tier("gold"));
		expect(frozen.tier("gold")).not.toEqual(frozen);
	});
});

describe("printing a builder", () => {
	it("shows the values set so far", () => {
		expect(inspect(CustomerBuilder.create().name("Alice"))).toContain("name: 'Alice'");
		expect(inspect(PersonBuilder.create().name("Bo").age(3))).toContain("age: 3");
	});
});

describe("what the visible values do not change", () => {
	it("reserves no property name: a property called values or data gets its own setter", () => {
		class DocumentBuilder extends CeriosAutoBuilder<{ values: string[]; data: string }>() {}

		expect(new DocumentBuilder().values(["a"]).data("d").build()).toEqual({ values: ["a"], data: "d" });
		expect(Object.keys(CustomerBuilder.create().name("Alice"))).toEqual([]);
	});

	it("does not let a change through the visible values reach the builder", () => {
		const builder = CustomerBuilder.create().name("Alice");
		const [key] = Object.getOwnPropertySymbols(builder);
		const visible = (builder as unknown as Record<symbol, Customer>)[key];

		expect(() => {
			visible.name = "Mallory";
		}).toThrow(TypeError);
		expect(builder.build().name).toBe("Alice");
	});
});
