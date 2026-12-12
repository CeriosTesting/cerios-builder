import { describe, expect, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import { ClassBuilderWith } from "../../src/cerios-class-builder";

// The README's Limitations section describes each of these. The tests pin what it says, so
// the documentation and the behaviour cannot drift apart unnoticed.

type Circle = { kind: "circle"; radius: number };
type Square = { kind: "square"; side: number };
type Shape = Circle | Square;

class ShapeBuilder extends CeriosAutoBuilder<Shape>() {}
class CircleBuilder extends CeriosAutoBuilder<Circle>() {}

class Person {
	name!: string;

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}

	greet(): string {
		return `Hi, ${this.name}`;
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {}

type Odd = { build: number; buildProp: string };

class OddBuilder extends CeriosAutoBuilder<Odd>() {}

class Ticket {
	status: string = "open";
	title!: string;

	constructor(data?: Partial<Ticket>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class TicketBuilder extends CeriosClassAutoBuilder(Ticket) {
	static createWithDefaults(): ClassBuilderWith<TicketBuilder, "status"> {
		return new TicketBuilder().status("open");
	}
}

describe("documented limitations", () => {
	it("a union target only has setters for the shared keys; one builder per member builds it", () => {
		const shared = new ShapeBuilder().kind("circle");

		// @ts-expect-error - `radius` is not a key of every member of the union
		expect(() => shared.radius(1)).not.toThrow();
		// @ts-expect-error - the compile-time check can never pass for a union target
		expect(() => shared.build()).not.toThrow();

		const shape: Shape = new CircleBuilder().kind("circle").radius(1).build();
		expect(shape).toEqual({ kind: "circle", radius: 1 });
	});

	it("a class builder's validator receives the collected values, not an instance", () => {
		const seen: unknown[] = [];
		const person = new PersonBuilder()
			.name("Alice")
			.addValidator((candidate) => {
				seen.push(candidate instanceof Person, typeof candidate.greet);
				return true;
			})
			.build();

		expect(seen).toEqual([false, "undefined"]);
		expect(person.greet()).toBe("Hi, Alice");
	});

	it("a property literally named after a Prop-suffixed setter has no setter of its own", () => {
		// `buildProp` sets the property `build`.
		const builder = new OddBuilder().buildProp(1);
		expect(builder.buildPartial()).toEqual({ build: 1 });

		// @ts-expect-error - the property `buildProp` is required and has no setter
		expect(() => builder.build()).not.toThrow();

		expect(OddBuilder.from({ build: 1, buildProp: "x" }).build()).toEqual({ build: 1, buildProp: "x" });
	});

	it("a class field with a default value still has to be set for the compile-time check", () => {
		const builder = new TicketBuilder().title("Broken");

		// @ts-expect-error - `status` has a default in the class, which the type cannot show
		expect(() => builder.build()).not.toThrow();

		expect(builder.buildUnsafe().status).toBe("open");
		expect(TicketBuilder.createWithDefaults().title("Broken").build().status).toBe("open");
	});

	it("a runtime required field counts what was set on the builder, not a default the class supplies", () => {
		const builder = new TicketBuilder({}, { requiredFields: ["status", "title"] }).title("Broken");

		let thrown: unknown;
		try {
			builder.buildWithoutCompileTimeValidation();
		} catch (error) {
			thrown = error;
		}

		expect(thrown).toBeInstanceOf(CeriosBuilderError);
		expect((thrown as CeriosBuilderError).missingFields).toEqual(["status"]);
		expect(builder.status("open").buildWithoutCompileTimeValidation().status).toBe("open");
	});

	it("a validator that throws is not wrapped in a CeriosBuilderError", () => {
		const reading = (values: Partial<Circle>): boolean => (values.radius as number).toFixed(1).length > 0;

		const plain = new CircleBuilder().kind("circle").addValidator(reading);
		const instance = new PersonBuilder().name("Alice").addValidator((values) => {
			throw new RangeError(`rejected ${values.name}`);
		});

		expect(() => plain.buildWithoutCompileTimeValidation()).toThrow(TypeError);
		expect(() => plain.buildWithoutCompileTimeValidation()).not.toThrow(CeriosBuilderError);
		expect(() => instance.build()).toThrow(RangeError);
		expect(() => instance.build()).toThrow("rejected Alice");
	});

	it("JSON.stringify(builder) shows the builder's fields, not the object being built", () => {
		const text = JSON.stringify({ shape: new CircleBuilder().kind("circle").radius(2) });
		const parsed = JSON.parse(text) as { shape: Record<string, unknown> };

		expect(parsed.shape).toEqual({ _actual: { kind: "circle", radius: 2 }, _requiredFields: {}, _validators: [] });
		expect(JSON.stringify(new CircleBuilder().kind("circle").radius(2).build())).toBe('{"kind":"circle","radius":2}');
	});
});
