import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { BuilderWith } from "../../src/cerios-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import { DeepReadonly } from "../../src/types";

type Config = {
	format: (value: string) => string;
	now: () => number;
	createdAt: Date;
	lookup: Map<string, { count: number }>;
	ids: Set<string>;
	nested: { label: string; values: number[] };
};

class ConfigBuilder extends CeriosAutoBuilder<Config>() {
	static createComplete(): BuilderWith<ConfigBuilder> {
		return new ConfigBuilder()
			.format((value) => value.trim())
			.now(() => 42)
			.createdAt(new Date(0))
			.lookup(new Map([["a", { count: 1 }]]))
			.ids(new Set(["x"]))
			.nested({ label: "n", values: [1, 2] });
	}
}

class Person {
	name!: string;

	constructor(data?: Partial<Person>) {
		if (data) {
			Object.assign(this, data);
		}
	}

	hello(): string {
		return "hi";
	}

	greet(greeting: string): string {
		return `${greeting}, ${this.name}`;
	}
}

class PersonBuilder extends CeriosClassAutoBuilder(Person) {
	static create(): PersonBuilder {
		return new PersonBuilder();
	}
}

// `DeepReadonly` used to recognise a function with `(...args: unknown[]) => unknown`, which
// only a parameterless function is assignable to. Every other function was mapped like an
// object and lost its call signature, so these calls ran fine but did not compile (TS2349).
describe("DeepReadonly - functions keep their call signature", () => {
	it("keeps a callback property with a parameter callable", () => {
		const config = ConfigBuilder.createComplete().buildDeepFrozen();

		expect(config.format("  x  ")).toBe("x");
		expect(config.now()).toBe(42);
	});

	it("keeps the methods of a Map and a Set callable", () => {
		const config = ConfigBuilder.createComplete().buildDeepFrozen();

		expect(config.lookup.get("a")?.count).toBe(1);
		expect(config.lookup.has("b")).toBe(false);
		expect(config.ids.has("x")).toBe(true);
	});

	it("keeps the methods of a Date callable, with and without arguments", () => {
		const config = ConfigBuilder.createComplete().buildDeepFrozen();

		expect(config.createdAt.getTime()).toBe(0);
		expect(config.createdAt.toLocaleDateString("en-US", { timeZone: "UTC" })).toBe("1/1/1970");
	});

	it("keeps a class method with a parameter callable on a deep-frozen instance", () => {
		const person = PersonBuilder.create().name("Alice").buildDeepFrozen();

		expect(person.hello()).toBe("hi");
		expect(person.greet("Hello")).toBe("Hello, Alice");
	});

	it("still makes nested data readonly", () => {
		const config = ConfigBuilder.createComplete().buildDeepFrozen();

		expect(() => {
			// @ts-expect-error - nested properties are readonly
			config.nested.label = "changed";
		}).toThrow(TypeError);
		expect(() => {
			// @ts-expect-error - nested arrays are readonly
			config.nested.values.push(3);
		}).toThrow(TypeError);
	});

	it("leaves a function type exactly as it was", () => {
		type Handler = (event: { id: string }, retries: number) => Promise<void>;
		const handler: Handler = async () => {};
		const readonlyHandler: DeepReadonly<Handler> = handler;
		const backAgain: Handler = readonlyHandler;

		expect(backAgain).toBe(handler);
	});
});
