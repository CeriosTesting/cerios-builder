import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

type Address = { city: string };

type User = {
	name: string;
	tags: string[];
	address?: Address;
};

class UserBuilder extends CeriosAutoBuilder<User>() {
	static create(): UserBuilder {
		return new UserBuilder();
	}
}

class Person {
	name!: string;
	tags!: string[];
	address?: Address;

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

// What comes out of a builder was already independent of it. What goes in was not: the
// builder kept a reference to every value it was given, so changing the original afterwards
// changed what the builder built.
describe("input isolation - values passed to a setter", () => {
	it("is not affected when the array handed to a setter is changed afterwards", () => {
		const tags = ["a"];
		const builder = UserBuilder.create().name("Alice").tags(tags);

		tags.push("b");

		expect(builder.build().tags).toEqual(["a"]);
	});

	it("lets one object be reused for several builders and adjusted in between", () => {
		const address = { city: "Utrecht" };
		const first = UserBuilder.create().address(address);
		address.city = "Zwolle";
		const second = UserBuilder.create().address(address);

		expect(first.buildPartial().address).toEqual({ city: "Utrecht" });
		expect(second.buildPartial().address).toEqual({ city: "Zwolle" });
	});

	it("is not affected on a class builder either", () => {
		const tags = ["a"];
		const address = { city: "Utrecht" };
		const builder = PersonBuilder.create().name("Alice").tags(tags).address(address);

		tags.push("b");
		address.city = "Zwolle";

		const person = builder.build();
		expect(person.tags).toEqual(["a"]);
		expect(person.address).toEqual({ city: "Utrecht" });
	});

	it("leaves the caller's own value untouched and usable", () => {
		const tags = ["a"];
		UserBuilder.create().name("Alice").tags(tags).buildDeepFrozen();

		expect(Object.isFrozen(tags)).toBe(false);
		expect(tags).toEqual(["a"]);
	});
});

describe("input isolation - the constructor seed", () => {
	it("is not affected when the seed object is changed afterwards", () => {
		const seed = { name: "Alice", tags: ["a"] };
		const builder = new UserBuilder(seed);

		seed.name = "CHANGED";
		seed.tags.push("b");

		expect(builder.buildPartial()).toEqual({ name: "Alice", tags: ["a"] });
	});

	it("is not affected on a class builder either", () => {
		const seed = { name: "Alice", tags: ["a"] };
		const builder = new PersonBuilder(seed);

		seed.name = "CHANGED";
		seed.tags.push("b");

		expect(builder.buildPartial()).toEqual({ name: "Alice", tags: ["a"] });
	});

	it("does not change the seed object", () => {
		const seed = { name: "Alice", tags: ["a"] };
		new UserBuilder(seed).name("Bob").tags(["z"]).build();

		expect(seed).toEqual({ name: "Alice", tags: ["a"] });
	});
});

describe("input isolation - validators", () => {
	it("does not let a validator change the builder by changing what it is given", () => {
		const builder = UserBuilder.create()
			.name("Alice")
			.tags(["b", "a"])
			.addValidator((user) => {
				user.tags?.sort();
				user.name = "CHANGED";
				return true;
			});

		const built = builder.build();

		expect(built).toEqual({ name: "Alice", tags: ["b", "a"] });
		expect(builder.buildPartial()).toEqual({ name: "Alice", tags: ["b", "a"] });
	});

	it("does not let a validator change a class builder either", () => {
		const builder = PersonBuilder.create()
			.name("Alice")
			.tags(["b", "a"])
			.addValidator((person) => {
				person.tags?.sort();
				return true;
			});

		expect(builder.build().tags).toEqual(["b", "a"]);
	});

	it("still shows validators the values that were set", () => {
		const seen: Array<Partial<User>> = [];
		UserBuilder.create()
			.name("Alice")
			.tags(["a"])
			.addValidator((user) => {
				seen.push(user);
				return true;
			})
			.build();

		expect(seen).toEqual([{ name: "Alice", tags: ["a"] }]);
	});
});
