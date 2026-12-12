import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { BuilderWith } from "../../src/cerios-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

enum Priority {
	Low,
	High,
}

// Numeric keys used to get no setter while the build gate still demanded them, so a type
// like this could not pass the compile-time check through setters at all.
type Counts = {
	[Priority.Low]: number;
	[Priority.High]: number;
	label: string;
	7?: string;
};

class CountsBuilder extends CeriosAutoBuilder<Counts>() {
	static create(): CountsBuilder {
		return new CountsBuilder();
	}

	withBothCounts(low: number, high: number): BuilderWith<this, Priority.Low | Priority.High, CountsBuilder> {
		return this[Priority.Low](low)[Priority.High](high);
	}
}

class Slots {
	0!: string;
	1?: string;
	name!: string;

	constructor(data?: Partial<Slots>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class SlotsBuilder extends CeriosClassAutoBuilder(Slots) {
	static create(): SlotsBuilder {
		return new SlotsBuilder();
	}
}

describe("auto builders - numeric property keys", () => {
	it("sets a numeric key with bracket access", () => {
		const counts = CountsBuilder.create()[Priority.Low](1)[Priority.High](2).label("x").build();

		expect(counts).toEqual({ 0: 1, 1: 2, label: "x" });
	});

	it("accepts the numeric literal as well as the enum member", () => {
		const counts = CountsBuilder.create()[0](1)[1](2).label("x")[7]("seven").build();

		expect(counts[7]).toBe("seven");
	});

	it("checks the value type of a numeric key", () => {
		const builder = CountsBuilder.create();

		// @ts-expect-error - the value of this key is a number
		const wrong = builder[Priority.Low]("one");

		expect(wrong.buildPartial()[Priority.Low]).toBe("one");
	});

	it("still demands a required numeric key that was not set", () => {
		const incomplete = CountsBuilder.create()[Priority.Low](1).label("x");

		// @ts-expect-error - Priority.High is required and not set
		expect(() => incomplete.build()).not.toThrow();
	});

	it("counts a numeric key set in a custom method", () => {
		const counts = CountsBuilder.create().withBothCounts(1, 2).label("x").build();

		expect(counts[Priority.High]).toBe(2);
	});

	it("removes an optional numeric key", () => {
		const builder = CountsBuilder.create()[7]("seven").removeOptionalProperty(7);

		expect(builder.buildPartial()).toEqual({});
	});

	it("sets numeric keys on a class builder", () => {
		const slots = SlotsBuilder.create()[0]("first")[1]("second").name("n").build();

		expect(slots).toBeInstanceOf(Slots);
		expect(slots[0]).toBe("first");
		expect(slots[1]).toBe("second");
	});

	it("still demands a required numeric key on a class builder", () => {
		const incomplete = SlotsBuilder.create().name("n");

		// @ts-expect-error - the key 0 is required and not set
		expect(() => incomplete.build()).not.toThrow();
	});
});
