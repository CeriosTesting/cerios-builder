import { describe, expect, expectTypeOf, it } from "vitest";

import { BuildableThis } from "../../src/auto-builder-core";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import {
	ClassBuilderComposerFromFactory,
	ClassBuilderWith,
	ClassBuilderWithout,
	ClassBuilderWithProperty,
	InternalClassBrand,
	WritableDataProperties,
} from "../../src/cerios-class-builder";
import type {
	BuilderComposerFromFactory,
	BuilderWith,
	BuilderWithout,
	BuilderWithProperty,
	InternalBuilderBrand,
} from "../../src/index";
import { MissingRequiredProperties } from "../../src/types";

// The helper types without the `Class` prefix work on a class builder too, with the same result
// as their `Class` counterparts, which stay available.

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

type BuildThis<B> = BuildableThis<B, InternalClassBrand<WritableDataProperties<Person>>>;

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

	it("is interchangeable with ClassBuilderWith", () => {
		expectTypeOf<BuilderWith<PersonBuilder, "name">>().toExtend<ClassBuilderWith<PersonBuilder, "name">>();
		expectTypeOf<ClassBuilderWith<PersonBuilder, "name">>().toExtend<BuilderWith<PersonBuilder, "name">>();
		expectTypeOf<BuilderWith<PersonBuilder>>().toExtend<ClassBuilderWith<PersonBuilder>>();
		expectTypeOf<ClassBuilderWith<PersonBuilder>>().toExtend<BuilderWith<PersonBuilder>>();
	});
});

describe("BuilderWithout on a class builder", () => {
	it("keeps the checked build methods unavailable after removing a required property", () => {
		const without = PersonBuilder.complete().withoutName();

		expectTypeOf<BuildThis<typeof without>>().toEqualTypeOf<MissingRequiredProperties<"name">>();
		expect(without.buildUnsafe().name).toBeUndefined();
		expect(PersonBuilder.complete().withoutNickname().build().nickname).toBeUndefined();
	});

	it("is interchangeable with ClassBuilderWithout", () => {
		expectTypeOf<BuilderWithout<PersonBuilder, "name">>().toEqualTypeOf<ClassBuilderWithout<PersonBuilder, "name">>();
	});
});

describe("BuilderWithProperty and BuilderComposerFromFactory on a class builder", () => {
	it("BuilderWithProperty is interchangeable with ClassBuilderWithProperty", () => {
		expectTypeOf<BuilderWithProperty<PersonBuilder, Person, "name">>().toExtend<
			ClassBuilderWithProperty<PersonBuilder, Person, "name">
		>();
		expectTypeOf<ClassBuilderWithProperty<PersonBuilder, Person, "name">>().toExtend<
			BuilderWithProperty<PersonBuilder, Person, "name">
		>();
	});

	it("BuilderComposerFromFactory requires the composer to finish the builder", () => {
		const addAge: BuilderComposerFromFactory<typeof PersonBuilder.withName> = (builder) => builder.age(4);
		// @ts-expect-error - the composer leaves age unset
		const leaveAsIs: BuilderComposerFromFactory<typeof PersonBuilder.withName> = (builder) => builder;

		expect(addAge(PersonBuilder.withName()).build().age).toBe(4);
		expect(leaveAsIs).toBeTypeOf("function");
		expectTypeOf<BuilderComposerFromFactory<typeof PersonBuilder.withName>>().toExtend<
			ClassBuilderComposerFromFactory<typeof PersonBuilder.withName>
		>();
	});
});

describe("the class builders' brand", () => {
	it("is the object builders' brand, which is what lets one set of helper types serve both", () => {
		expectTypeOf<InternalClassBrand<{ id: string }>>().toEqualTypeOf<InternalBuilderBrand<{ id: string }>>();
	});
});
