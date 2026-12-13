import { describe, expect, expectTypeOf, it } from "vitest";

import { BuildableThis } from "../../src/auto-builder-core";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import { WritableDataProperties } from "../../src/cerios-class-builder";
import type {
	BuilderComposerFromFactory,
	BuilderWith,
	BuilderWithout,
	BuilderWithProperty,
	InternalBuilderBrand,
} from "../../src/index";
import { MissingRequiredProperties } from "../../src/types";

// One set of helper types serves both auto builders: these are the class-builder cases.

class Person {
	name!: string;
	age!: number;
	nickname?: string;

	constructor(data?: Partial<Person>) {
		Object.assign(this, data);
	}

	greet(): string {
		return `Hi, ${this.name}`;
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): PersonBuilder {
		return new PersonBuilder();
	}

	static withName(): BuilderWith<PersonBuilder, "name"> {
		return PersonBuilder.create().name("Alice");
	}

	static complete(): BuilderWith<PersonBuilder> {
		return PersonBuilder.create().name("Alice").age(30);
	}

	asAdult(): BuilderWith<this, "age", PersonBuilder> {
		return this.age(18);
	}

	asAdultWithoutKeysFrom(): BuilderWith<this, "age"> {
		return this.age(18);
	}

	named(name: string, age: number): BuilderWith<this, "name" | "age", PersonBuilder> {
		return this.name(name).age(age);
	}

	withoutName(): BuilderWithout<this, "name", PersonBuilder> {
		return this.removeRequiredProperty("name");
	}

	withoutNickname(): BuilderWithout<this, "nickname", PersonBuilder> {
		return this.removeOptionalProperty("nickname");
	}

	renamed(): BuilderWithProperty<this, Person, "name"> {
		return this.name("Bob");
	}
}

type BuildThis<B> = BuildableThis<B, InternalBuilderBrand<WritableDataProperties<Person>>>;

describe("BuilderWith on a class builder", () => {
	it("types factories and custom methods, in each form", () => {
		expect(PersonBuilder.withName().age(1).build().greet()).toBe("Hi, Alice");
		expect(PersonBuilder.complete().build()).toBeInstanceOf(Person);
		expect(PersonBuilder.create().name("n").asAdult().build().age).toBe(18);
		expect(PersonBuilder.create().name("n").asAdultWithoutKeysFrom().build().age).toBe(18);
		expect(PersonBuilder.create().named("n", 2).build().age).toBe(2);
		expect(PersonBuilder.create().renamed().age(1).build().name).toBe("Bob");
	});

	it("means every data property when no keys are given, never the methods", () => {
		expectTypeOf<BuildThis<ReturnType<typeof PersonBuilder.complete>>>().toEqualTypeOf<
			ReturnType<typeof PersonBuilder.complete>
		>();
	});

	it("names the properties still missing in the build error", () => {
		expectTypeOf<BuildThis<ReturnType<typeof PersonBuilder.withName>>>().toEqualTypeOf<
			MissingRequiredProperties<"age">
		>();
		// @ts-expect-error - age is not set
		PersonBuilder.withName().build();
	});
});

describe("BuilderWithout on a class builder", () => {
	it("keeps the checked build methods unavailable after removing a required property", () => {
		const without = PersonBuilder.complete().withoutName();

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name">>();
		expect(without.buildUnsafe().name).toBeUndefined();
		expect(PersonBuilder.complete().withoutNickname().build().nickname).toBeUndefined();
	});
});

describe("BuilderWithProperty and BuilderComposerFromFactory on a class builder", () => {
	it("BuilderWithProperty is what a class builder's setter returns", () => {
		expectTypeOf(PersonBuilder.create().name("n")).toEqualTypeOf<BuilderWithProperty<PersonBuilder, Person, "name">>();
	});

	it("BuilderComposerFromFactory requires the composer to finish the builder", () => {
		const addAge: BuilderComposerFromFactory<typeof PersonBuilder.withName> = (builder) => builder.age(4);
		// @ts-expect-error - the composer leaves age unset
		const leaveAsIs: BuilderComposerFromFactory<typeof PersonBuilder.withName> = (builder) => builder;

		expect(addAge(PersonBuilder.withName()).build().age).toBe(4);
		expect(leaveAsIs).toBeTypeOf("function");
	});
});
