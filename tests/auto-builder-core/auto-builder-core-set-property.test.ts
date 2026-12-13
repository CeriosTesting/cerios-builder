import { describe, expect, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { BuilderWith } from "../../src/cerios-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// setProperty(key, value) is the method every generated setter calls. It is public so a
// property without a generated setter, or a key computed in a custom method, can be set
// with the same typing and the same compile-time tracking.

function captureError(fn: () => unknown): CeriosBuilderError {
	try {
		fn();
	} catch (error) {
		return error as CeriosBuilderError;
	}
	return expect.unreachable("should have thrown");
}

const entityId = Symbol("entityId");

interface Entity {
	[entityId]: string;
	name: string;
	tags?: string[];
	build: number;
	buildProp: string;
}

class EntityBuilder extends CeriosAutoBuilder<Entity>() {
	renamed(name: string): BuilderWith<this, "name", EntityBuilder> {
		return this.setProperty("name", name.trim());
	}
}

describe("setProperty on the object auto builder", () => {
	it("sets a property and counts it toward the compile-time check", () => {
		const entity = new EntityBuilder()
			.setProperty(entityId, "e-1")
			.setProperty("name", "Alice")
			.buildProp(1)
			.setProperty("buildProp", "x")
			.build();

		expect(entity).toEqual({ [entityId]: "e-1", name: "Alice", build: 1, buildProp: "x" });
	});

	it("sets a symbol-keyed property, which has no generated setter", () => {
		const builder = new EntityBuilder().setProperty(entityId, "e-1");

		expect(builder.buildPartial()[entityId]).toBe("e-1");
	});

	it("sets a property named after a builder member and one named like its Prop setter", () => {
		const builder = new EntityBuilder().setProperty("build", 2).setProperty("buildProp", "y");

		expect(builder.buildPartial()).toEqual({ build: 2, buildProp: "y" });
	});

	it("still demands every required property", () => {
		const builder = new EntityBuilder().setProperty("name", "Alice").buildProp(1).setProperty("buildProp", "x");

		// @ts-expect-error - the symbol-keyed property is not set
		expect(() => builder.build()).not.toThrow();
	});

	it("checks the key and the value against the type", () => {
		const builder = new EntityBuilder();

		// @ts-expect-error - not a property of Entity
		builder.setProperty("unknown", 1);
		// @ts-expect-error - name is a string
		builder.setProperty("name", 1);
		// @ts-expect-error - tags is an array of strings
		builder.setProperty("tags", [1]);
		expect(builder.buildPartial()).toEqual({});
	});

	it("counts nothing as set when the key is a union", () => {
		const key = Math.random() > 2 ? ("name" as const) : ("buildProp" as const);
		const builder = new EntityBuilder().setProperty(entityId, "e-1").buildProp(1).setProperty(key, "z");

		// @ts-expect-error - neither name nor buildProp counts as set
		expect(() => builder.build()).not.toThrow();
		// Math.random() never exceeds 2, so the key is buildProp at runtime.
		expect(builder.buildPartial()).toEqual({ [entityId]: "e-1", build: 1, buildProp: "z" });
	});

	it("works in a custom method", () => {
		expect(new EntityBuilder().renamed("  Alice ").buildPartial()).toEqual({ name: "Alice" });
	});

	it("copies the value and leaves the builder it was called on alone", () => {
		const tags = ["a"];
		const original = new EntityBuilder();
		const builder = original.setProperty("tags", tags);
		tags.push("b");

		expect(builder.buildPartial().tags).toEqual(["a"]);
		expect(original.buildPartial()).toEqual({});
	});

	it("refuses __proto__", () => {
		const builder = new EntityBuilder() as unknown as { setProperty(key: string, value: unknown): unknown };

		expect(captureError(() => builder.setProperty("__proto__", {})).code).toBe("UNSAFE_PROPERTY_KEY");
	});
});

const personId = Symbol("personId");

class Person {
	[personId]!: string;
	name!: string;
	readonly createdAt: number = 0;

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}

	get label(): string {
		return `#${this.name}`;
	}

	greet(): string {
		return `Hi, ${this.name}`;
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {}

describe("setProperty on the class auto builder", () => {
	it("sets a writable data property, a symbol key included, and counts it toward the compile-time check", () => {
		const person = new PersonBuilder().setProperty(personId, "p-1").setProperty("name", "Alice").build();

		expect(person).toBeInstanceOf(Person);
		expect(person[personId]).toBe("p-1");
		expect(person.greet()).toBe("Hi, Alice");
	});

	it("accepts only writable data properties", () => {
		const builder = new PersonBuilder();

		// @ts-expect-error - a method is not a data property
		builder.setProperty("greet", () => "x");
		// @ts-expect-error - a readonly field is set by the class
		builder.setProperty("createdAt", 1);
		// @ts-expect-error - a getter-only accessor cannot be set
		expect(() => builder.setProperty("label", "x")).toThrow(CeriosBuilderError);
		expect(builder.buildPartial()).toEqual({});
	});

	it("refuses a getter-only accessor at runtime too", () => {
		const builder = new PersonBuilder() as unknown as { setProperty(key: string, value: unknown): unknown };

		expect(captureError(() => builder.setProperty("label", "x")).code).toBe("READ_ONLY_ACCESSOR");
	});
});
