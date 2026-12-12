// oxlint-disable typescript/no-deprecated -- the hand-written builders are covered on purpose
import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { BuilderStep, CeriosBuilder } from "../../src/cerios-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import { CeriosClassBuilder, ClassBuilderStep, ClassConstructor } from "../../src/cerios-class-builder";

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

class HandWrittenUserBuilder extends CeriosBuilder<User> {
	constructor(
		data: Partial<User> = {},
		requiredFields?: ReadonlyArray<"name" | "tags" | "address" | "address.city">,
		validators?: Array<(obj: Partial<User>) => boolean | string>,
	) {
		super(data, requiredFields, validators);
	}

	tags(value: string[]): BuilderStep<this, User, "tags"> {
		return this.setProperty("tags", value);
	}

	nameAndTags(name: string, tags: string[]): BuilderStep<this, User, "name" | "tags"> {
		return this.setProperties({ name, tags });
	}

	city(value: Address): BuilderStep<this, User, "address"> {
		return this.setNestedProperty("address", value);
	}

	tag(value: string): BuilderStep<this, User, "tags"> {
		return this.addToArrayProperty("tags", value);
	}
}

class Group {
	members!: Address[];
	lead?: Address;

	constructor(data?: Partial<Group>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class HandWrittenGroupBuilder extends CeriosClassBuilder<Group> {
	constructor(
		classConstructor: ClassConstructor<Group> = Group,
		data: Partial<Group> = {},
		validators?: Array<(obj: Partial<Group>) => boolean | string>,
		requiredFields?: Set<string>,
	) {
		super(classConstructor, data, validators, requiredFields);
	}

	lead(value: Address): ClassBuilderStep<this, Group, "lead"> {
		return this.setProperty("lead", value);
	}

	member(value: Address): ClassBuilderStep<this, Group, "members"> {
		return this.addToArrayProperty("members", value);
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

describe("input isolation - the hand-written builders", () => {
	it("copies the value given to setProperty", () => {
		const tags = ["a"];
		const builder = new HandWrittenUserBuilder().tags(tags);
		tags.push("b");

		expect(builder.buildPartial().tags).toEqual(["a"]);
	});

	it("copies the values given to setProperties", () => {
		const tags = ["a"];
		const builder = new HandWrittenUserBuilder().nameAndTags("Alice", tags);
		tags.push("b");

		expect(builder.buildPartial()).toEqual({ name: "Alice", tags: ["a"] });
	});

	it("copies the value given to setNestedProperty", () => {
		const address = { city: "Utrecht" };
		const builder = new HandWrittenUserBuilder().city(address);
		address.city = "Zwolle";

		expect(builder.buildPartial().address).toEqual({ city: "Utrecht" });
	});

	it("copies the value given to addToArrayProperty", () => {
		const member = { city: "Utrecht" };
		const builder = new HandWrittenGroupBuilder().member(member);
		member.city = "Zwolle";

		expect(builder.buildPartial().members).toEqual([{ city: "Utrecht" }]);
	});

	it("copies the value given to a class builder's setProperty", () => {
		const lead = { city: "Utrecht" };
		const builder = new HandWrittenGroupBuilder().lead(lead);
		lead.city = "Zwolle";

		expect(builder.buildPartial().lead).toEqual({ city: "Utrecht" });
	});

	it("keeps appending to an array property working", () => {
		const builder = new HandWrittenUserBuilder().tag("a").tag("b");

		expect(builder.buildPartial().tags).toEqual(["a", "b"]);
	});
});
