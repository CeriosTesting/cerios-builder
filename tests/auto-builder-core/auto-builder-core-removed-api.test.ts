import { describe, expect, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import * as api from "../../src/index";

// What 2.0 removed. The deprecated hand-written builders and their helper types are gone, and
// the two removals nothing would report at compile time fail loudly instead of silently.

type User = { id: string; name: string };

class Person {
	id!: string;
	name!: string;

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

function captureError(fn: () => unknown): CeriosBuilderError {
	try {
		fn();
	} catch (error) {
		return error as CeriosBuilderError;
	}
	return expect.unreachable("should have thrown");
}

describe("the deprecated builders are no longer exported", () => {
	it("exports neither CeriosBuilder nor CeriosClassBuilder", () => {
		expect("CeriosBuilder" in api).toBe(false);
		expect("CeriosClassBuilder" in api).toBe(false);
	});

	it("exports none of the deprecated helper types", () => {
		// @ts-expect-error - removed in 2.0, use BuilderWith
		type Step = api.BuilderStep<unknown, User, "id">;
		// @ts-expect-error - removed in 2.0, use ClassBuilderWith
		type ClassStep = api.ClassBuilderStep<unknown, Person, "id">;
		// @ts-expect-error - removed in 2.0, use BuilderWith
		type Preset = api.BuilderPreset<unknown, User, "id">;
		// @ts-expect-error - removed in 2.0, use ClassBuilderWith
		type ClassPreset = api.ClassBuilderPreset<unknown, Person, "id">;
		// @ts-expect-error - removed in 2.0, use BuilderComposerFromFactory
		type Composer = api.BuilderComposer<unknown, User>;
		// @ts-expect-error - removed in 2.0, use ClassBuilderComposerFromFactory
		type ClassComposer = api.ClassBuilderComposer<unknown, Person>;
		// @ts-expect-error - removed in 2.0, use BuilderWith
		type Gate = api.BuildGate<User>;
		// @ts-expect-error - removed in 2.0, use ClassBuilderWith
		type ClassGate = api.ClassBuildGate<Person>;
		// @ts-expect-error - removed in 2.0, use BuilderWithProperty
		type Former = api.InternalBuilderStep<unknown, User, "id">;
		// @ts-expect-error - removed in 2.0, use ClassBuilderWithProperty
		type ClassFormer = api.InternalClassBuilderStep<unknown, Person, "id">;
		// @ts-expect-error - removed in 2.0, use RequiredFieldsRecord
		type Template = api.RequiredFieldsTemplate<User>;
		// @ts-expect-error - removed in 2.0, use BuilderWith
		type Brand = api.CeriosBrand<User>;
		// @ts-expect-error - removed in 2.0, use ClassBuilderWith
		type ClassBrand = api.CeriosClassBrand<Person>;
		// @ts-expect-error - removed in 2.0, use BuilderComposerFromFactory
		type Built = api.BuilderType<unknown>;

		// A tuple, not a union: each removed name resolves to an error type.
		const used: Array<
			[
				Step,
				ClassStep,
				Preset,
				ClassPreset,
				Composer,
				ClassComposer,
				Gate,
				ClassGate,
				Former,
				ClassFormer,
				Template,
				Brand,
				ClassBrand,
				Built,
			]
		> = [];
		expect(used).toEqual([]);
	});
});

describe("a builder that still declares a removed static", () => {
	it("throws when an object builder declares requiredTemplate", () => {
		class UserBuilder extends CeriosAutoBuilder<User>() {
			static requiredTemplate = ["id"];
		}

		const error = captureError(() => new UserBuilder());

		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toContain("requiredTemplate");
		expect(error.message).toContain("requiredFields");
	});

	it("throws when a class builder declares requiredDataProperties", () => {
		class PersonBuilder extends CeriosClassAutoBuilder(Person) {
			static requiredDataProperties = ["id"];
		}

		const error = captureError(() => new PersonBuilder());

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toContain("requiredDataProperties");
		expect(error.message).toContain("requiredFields");
	});

	it("throws for a static declared further up the builder's own class hierarchy", () => {
		class BaseUserBuilder extends CeriosAutoBuilder<User>() {
			static requiredTemplate = ["id"];
		}
		class AdminBuilder extends BaseUserBuilder {}

		expect(captureError(() => new AdminBuilder()).code).toBe("INVALID_OPTIONS");
	});
});

describe("a removed static on an anonymous builder class", () => {
	it("names the builder generically", () => {
		// A class expression inside an array literal gets no inferred name.
		const [Anonymous] = [
			class extends CeriosAutoBuilder<User>() {
				static requiredTemplate = ["id"];
			},
		];
		expect(Anonymous.name).toBe("");

		expect(captureError(() => new Anonymous()).message).toContain("This builder declares static requiredTemplate");
	});
});

describe("the removed positional constructor arguments", () => {
	it("throws for required fields passed as the second argument of an object builder", () => {
		class UserBuilder extends CeriosAutoBuilder<User>() {}
		const Untyped = UserBuilder as unknown as new (data: object, fields: string[]) => unknown;

		const error = captureError(() => new Untyped({}, ["id"]));

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toContain("{ requiredFields");
	});

	it("throws for a class passed as the first argument of a class builder", () => {
		class PersonBuilder extends CeriosClassAutoBuilder(Person) {}
		const Untyped = PersonBuilder as unknown as new (cls: unknown, data: object) => unknown;

		const error = captureError(() => new Untyped(Person, { id: "1" }));

		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toContain("CeriosClassAutoBuilder(Class)");
	});
});

describe("names that are no longer builder members", () => {
	type Editor = {
		setProperties: string;
		setNestedProperty: string;
		addToArrayProperty: string;
		getRequiredTemplate: string;
	};

	it("get a setter under their own name", () => {
		class EditorBuilder extends CeriosAutoBuilder<Editor>() {}

		const built = new EditorBuilder()
			.setProperties("a")
			.setNestedProperty("b")
			.addToArrayProperty("c")
			.getRequiredTemplate("d")
			.build();

		expect(built).toEqual({
			setProperties: "a",
			setNestedProperty: "b",
			addToArrayProperty: "c",
			getRequiredTemplate: "d",
		});
	});
});
