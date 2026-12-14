import { describe, expect, expectTypeOf, it } from "vitest";

import { BuilderExtension, BuilderInit } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder, ClassAutoBuilderBase } from "../../src/cerios-class-auto-builder";
import { ClassPath, DataPropertiesOnly } from "../../src/cerios-class-builder";

// An addValidator() validator runs before the class is instantiated: it receives the collected
// values, a plain object without the class's methods. Its parameter type says so.

class Person {
	name!: string;
	age!: number;
	nickname?: string;

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}

	isAdult(): boolean {
		return this.age >= 18;
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {}

describe("the parameter of a class builder's validator", () => {
	it("lists the data properties and not the methods", () => {
		new PersonBuilder().addValidator((candidate) => {
			expectTypeOf(candidate).toEqualTypeOf<Partial<DataPropertiesOnly<Person>>>();
			// @ts-expect-error - a validator never receives the class's methods
			candidate.isAdult?.();
			return true;
		});
	});

	it("is typed the same way in the constructor's validators option", () => {
		class ValidatedBuilder extends CeriosClassAutoBuilder(Person) {
			constructor(data?: Partial<Person>) {
				super(data, {
					validators: [
						(candidate): boolean | string => {
							expectTypeOf(candidate).toEqualTypeOf<Partial<DataPropertiesOnly<Person>>>();
							return (candidate.age ?? 0) >= 18 || "Must be an adult";
						},
					],
				});
			}
		}

		expect(() => new ValidatedBuilder().name("Kid").age(10).build()).toThrow("Must be an adult");
		expectTypeOf<BuilderInit<Person, ClassPath<Person>, DataPropertiesOnly<Person>>["validators"]>().toEqualTypeOf<
			Array<(obj: Partial<DataPropertiesOnly<Person>>) => boolean | string> | undefined
		>();
	});

	it("still accepts a validator written with the class type", () => {
		function hasName(candidate: Partial<Person>): boolean | string {
			return candidate.name !== undefined || "Name is required";
		}

		expect(() => new PersonBuilder().addValidator(hasName).age(30).buildUnsafe()).not.toThrow();
		expect(() => new PersonBuilder().addValidator(hasName).age(30).buildWithoutCompileTimeValidation()).toThrow(
			"Name is required",
		);
	});

	it("is unchanged for the object builder", () => {
		type User = { id: string; greet?: () => string };
		class UserBuilder extends CeriosAutoBuilder<User>() {}

		new UserBuilder().addValidator((candidate) => {
			expectTypeOf(candidate).toEqualTypeOf<Partial<User>>();
			return true;
		});
	});
});

describe("the parameter of a validator added in a base-builder function", () => {
	it("lists the base class's data properties and not its methods", () => {
		// oxlint-disable-next-line typescript/explicit-function-return-type -- the return type names the class declared inside; BuilderExtension is applied in the return statement
		function SharedRules<TBuilder extends ClassAutoBuilderBase<Person>>(Builder: TBuilder) {
			abstract class Shared extends Builder {
				adultsOnly(): this {
					return this.addValidator((candidate) => {
						expectTypeOf(candidate).toEqualTypeOf<Partial<DataPropertiesOnly<Person>>>();
						return (candidate.age ?? 0) >= 18 || "Must be an adult";
					});
				}
			}
			return Shared as BuilderExtension<TBuilder, Shared>;
		}
		class SharedBuilder extends SharedRules(CeriosClassAutoBuilder(Person)) {}

		expect(() => new SharedBuilder().adultsOnly().name("Kid").age(10).build()).toThrow("Must be an adult");
	});
});
