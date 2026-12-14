import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import type {
	BuilderComposerFromFactory,
	BuilderInit,
	BuilderWith,
	BuilderWithout,
	ClassPath,
	DataPropertiesOnly,
	RequiredFieldsRecord,
	WritableDataProperties,
} from "../../src/index";

// On a class builder, the helper types and the removal methods work with the properties a
// setter can set: the writable data properties, which is also what the build gate checks.
// Methods, `readonly` fields and getters have no setter.

class Person {
	name!: string;
	age?: number;
	readonly id: string = "p1";

	constructor(data?: Partial<Person>) {
		Object.assign(this, data);
	}

	get display(): string {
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

	withoutName(): BuilderWithout<this, "name", PersonBuilder> {
		return this.removeRequiredProperty("name");
	}
}

// Each alias names a key that no setter sets, so each is a compile error.
// @ts-expect-error - greet is a method
type GreetIsNotAKey = BuilderWith<PersonBuilder, "greet", PersonBuilder>;
// @ts-expect-error - display is a getter
type DisplayIsNotAKey = BuilderWith<PersonBuilder, "display">;
// @ts-expect-error - id is readonly
type IdIsNotAKey = BuilderWith<PersonBuilder, "id">;
// @ts-expect-error - greet is a method, not a property to remove
type GreetIsNotRemovable = BuilderWithout<PersonBuilder, "greet">;
type NotKeys = GreetIsNotAKey | DisplayIsNotAKey | IdIsNotAKey | GreetIsNotRemovable;

describe("class builder helper types", () => {
	it("BuilderComposerFromFactory is satisfied without the getter and the readonly field", () => {
		const finish: BuilderComposerFromFactory<typeof PersonBuilder.create> = (builder) => builder.name("Alice");

		expect(finish(PersonBuilder.create()).build().display).toBe("Alice (p1)");
	});

	it("accept only properties a setter can set", () => {
		expect(PersonBuilder.create().name("Alice").withoutName().buildPartial()).toEqual({});
		expect<NotKeys | undefined>(undefined).toBeUndefined();
	});
});

describe("class builder removal methods", () => {
	it("removeRequiredProperty accepts only writable data properties", () => {
		const builder = PersonBuilder.create().name("Alice");

		// @ts-expect-error - id is readonly: removing it would leave the builder unbuildable
		builder.removeRequiredProperty("id");
		// @ts-expect-error - display is a getter
		builder.removeRequiredProperty("display");
		expect(builder.removeRequiredProperty("name").buildPartial()).toEqual({});
	});

	it("removeOptionalProperty accepts only writable data properties", () => {
		// @ts-expect-error - greet is a method
		PersonBuilder.create().removeOptionalProperty("greet");
		expect(PersonBuilder.create().age(3).removeOptionalProperty("age").buildPartial()).toEqual({});
	});
});

describe("the record form of requiredFields on a class builder", () => {
	it("does not have to list a readonly field or a getter, but may list a readonly field", () => {
		class ListedBuilder extends CeriosClassAutoBuilder(Person) {
			constructor(data?: Partial<Person>) {
				super(data, { requiredFields: { name: true } });
			}
		}
		class WithIdBuilder extends CeriosClassAutoBuilder(Person) {
			constructor(data?: Partial<Person>) {
				super(data, { requiredFields: { name: true, id: true } });
			}
		}

		expect(new ListedBuilder().name("Alice").build().id).toBe("p1");
		expect(new WithIdBuilder().name("Alice").build().id).toBe("p1");
		expect(PersonBuilder.create().setRequiredFields({ name: true }).name("Alice").build().name).toBe("Alice");
	});

	it("still has to list every writable required property", () => {
		// @ts-expect-error - name is missing
		const record: RequiredFieldsRecord<DataPropertiesOnly<Person>, WritableDataProperties<Person>> = { id: true };
		const init: BuilderInit<Person, ClassPath<Person>, DataPropertiesOnly<Person>, WritableDataProperties<Person>> = {
			// @ts-expect-error - name is missing
			requiredFields: {},
		};

		expect([record, init]).toHaveLength(2);
	});

	it("keeps a readonly property of an object type required: it has a setter there", () => {
		interface Account {
			readonly id: string;
			owner: string;
		}
		class AccountBuilder extends CeriosAutoBuilder<Account>() {
			constructor(data?: Partial<Account>) {
				// @ts-expect-error - id is missing
				super(data, { requiredFields: { owner: true } });
			}
		}

		expect(new AccountBuilder().id("1").owner("o").build()).toEqual({ id: "1", owner: "o" });
	});
});
