import { describe, expect, it } from "vitest";

import { RESERVED_BUILDER_NAMES } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// 1.x reserved the names of the builder's internal members, so a property with one of those
// names got a `Prop`-suffixed setter. Since 2.0 a builder has no internal members at runtime,
// and these properties get setters under their own names.

const FORMER_INTERNAL_NAMES = [
	"createBuilder",
	"instantiateBuilder",
	"getClassConstructor",
	"validateRequiredFields",
	"runValidators",
	"assertValid",
	"instantiate",
	"snapshot",
	"_actual",
	"_requiredFields",
	"_validators",
	"_classConstructor",
] as const;

type Internals = { [K in (typeof FORMER_INTERNAL_NAMES)[number]]: string };

class InternalsBuilder extends CeriosAutoBuilder<Internals>() {}

class InternalsClass {
	createBuilder!: string;
	instantiateBuilder!: string;
	getClassConstructor!: string;
	validateRequiredFields!: string;
	runValidators!: string;
	assertValid!: string;
	instantiate!: string;
	snapshot!: string;
	_actual!: string;
	_requiredFields!: string;
	_validators!: string;
	_classConstructor!: string;

	constructor(data?: Partial<InternalsClass>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class InternalsClassBuilder extends CeriosClassAutoBuilder(InternalsClass) {}

const expected = Object.fromEntries(FORMER_INTERNAL_NAMES.map((name) => [name, name.toUpperCase()]));

describe("properties named like a 1.x internal member", () => {
	it("are no longer reserved", () => {
		const reserved = new Set<string>(RESERVED_BUILDER_NAMES);

		expect(FORMER_INTERNAL_NAMES.filter((name) => reserved.has(name))).toEqual([]);
	});

	it("get bare setters on the object builder, which count toward the compile-time check", () => {
		const built = new InternalsBuilder()
			.createBuilder("CREATEBUILDER")
			.instantiateBuilder("INSTANTIATEBUILDER")
			.getClassConstructor("GETCLASSCONSTRUCTOR")
			.validateRequiredFields("VALIDATEREQUIREDFIELDS")
			.runValidators("RUNVALIDATORS")
			.assertValid("ASSERTVALID")
			.instantiate("INSTANTIATE")
			.snapshot("SNAPSHOT")
			._actual("_ACTUAL")
			._requiredFields("_REQUIREDFIELDS")
			._validators("_VALIDATORS")
			._classConstructor("_CLASSCONSTRUCTOR")
			.build();

		expect(built).toEqual(expected);
	});

	it("get bare setters on the class builder, which count toward the compile-time check", () => {
		const built = new InternalsClassBuilder()
			.createBuilder("CREATEBUILDER")
			.instantiateBuilder("INSTANTIATEBUILDER")
			.getClassConstructor("GETCLASSCONSTRUCTOR")
			.validateRequiredFields("VALIDATEREQUIREDFIELDS")
			.runValidators("RUNVALIDATORS")
			.assertValid("ASSERTVALID")
			.instantiate("INSTANTIATE")
			.snapshot("SNAPSHOT")
			._actual("_ACTUAL")
			._requiredFields("_REQUIREDFIELDS")
			._validators("_VALIDATORS")
			._classConstructor("_CLASSCONSTRUCTOR")
			.build();

		expect(built).toBeInstanceOf(InternalsClass);
		expect(Object.fromEntries(Object.entries(built))).toEqual(expected);
	});

	it("leave the builder working: required fields, validators and copies", () => {
		const builder = new InternalsBuilder(undefined, {
			requiredFields: ["_actual"],
			validators: [(data): boolean | string => data.snapshot !== "bad" || "bad snapshot"],
		})._actual("a");

		expect(builder.clone().buildWithoutCompileTimeValidation()).toEqual({ _actual: "a" });
		expect(() => builder.snapshot("bad").buildWithoutCompileTimeValidation()).toThrow("bad snapshot");
		expect(() => new InternalsBuilder(undefined, { requiredFields: ["_actual"] }).buildUnsafe()).not.toThrow();
	});

	it("can also be builder subclass fields without disturbing the builder", () => {
		class FieldBuilder extends CeriosAutoBuilder<{ id: string }>() {
			readonly _actual = "a subclass field";
		}

		const builder = new FieldBuilder().id("1");
		expect(builder._actual).toBe("a subclass field");
		expect(builder.build()).toEqual({ id: "1" });
	});
});

describe("a builder method called on something that is not a builder", () => {
	it("throws a TypeError that says so", () => {
		const builder = new InternalsBuilder();
		// oxlint-disable-next-line typescript/unbound-method -- detaching the method is what this test is about
		const { buildUnsafe } = builder;

		expect(() => buildUnsafe.call(undefined)).toThrow(TypeError);
		expect(() => buildUnsafe.call({})).toThrow("not a builder");
	});
});
