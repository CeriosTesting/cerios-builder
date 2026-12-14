import { describe, expect, expectTypeOf, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import type { BuilderWith } from "../../src/index";

// `BuilderWith<this>` - every property, in an instance method - on both auto builders.

interface User {
	id: string;
	name: string;
	nickname?: string;
}

class UserBuilder extends CeriosAutoBuilder<User>() {
	static create(): UserBuilder {
		return new UserBuilder();
	}

	complete(): BuilderWith<this> {
		return this.id("1").name("Alice");
	}

	completeWithOptional(): BuilderWith<this> {
		return this.id("1").name("Alice").nickname("Al");
	}

	incomplete(): BuilderWith<this> {
		// @ts-expect-error - name is not set
		return this.id("1");
	}
}

class Person {
	name!: string;
	age?: number;
	readonly id: string = "p1";

	constructor(data?: Partial<Person>) {
		Object.assign(this, data);
	}

	get label(): string {
		return `${this.name} (${this.id})`;
	}

	greet(): string {
		return `Hi, ${this.name}`;
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): PersonBuilder {
		return new PersonBuilder();
	}

	static completeFactory(): BuilderWith<PersonBuilder> {
		return PersonBuilder.create().name("Alice");
	}

	complete(): BuilderWith<this> {
		return this.name("Alice");
	}

	incomplete(): BuilderWith<this> {
		// @ts-expect-error - name is not set
		return this.age(3);
	}
}

describe("BuilderWith<this> on an object builder", () => {
	it("compiles in a method that sets every required property, and builds", () => {
		expect(UserBuilder.create().complete().build()).toEqual({ id: "1", name: "Alice" });
		expect(UserBuilder.create().completeWithOptional().build().nickname).toBe("Al");
	});

	it("is the builder type the method was called on", () => {
		expectTypeOf(UserBuilder.create().complete()).toEqualTypeOf<BuilderWith<UserBuilder>>();
	});

	it("fails to compile when a required property is not set", () => {
		expect(UserBuilder.create().incomplete().buildPartial()).toEqual({ id: "1" });
	});
});

describe("BuilderWith<this> on a class builder", () => {
	it("compiles in a method that sets every writable data property, and builds", () => {
		const person = PersonBuilder.create().complete().build();

		expect(person.greet()).toBe("Hi, Alice");
		expect(person.label).toBe("Alice (p1)");
	});

	it("does not demand a readonly field or a getter, which have no setter", () => {
		expect(PersonBuilder.completeFactory().build().id).toBe("p1");
	});

	it("fails to compile when a required property is not set", () => {
		expect(PersonBuilder.create().incomplete().buildPartial()).toEqual({ age: 3 });
	});
});
