import { describe, expect, it } from "vitest";

import { builderClone, deepClone, deepCloneState } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

/** Keeps its state in a #private field and says nothing about copying. */
class OpaqueMoney {
	#cents: number;

	constructor(cents: number) {
		this.#cents = cents;
	}

	get cents(): number {
		return this.#cents;
	}
}

/** The same class, telling the builder how to copy it. */
class Money {
	#cents: number;

	constructor(cents: number) {
		this.#cents = cents;
	}

	get cents(): number {
		return this.#cents;
	}

	add(cents: number): void {
		this.#cents += cents;
	}

	[builderClone](): Money {
		return new Money(this.#cents);
	}
}

/** Immutable, so it hands itself back to be shared. */
class Currency {
	static copies = 0;
	readonly #code: string;

	constructor(code: string) {
		this.#code = code;
	}

	get code(): string {
		return this.#code;
	}

	[builderClone](): this {
		Currency.copies++;
		return this;
	}
}

/** A built-in subclass with its own copy method, which wins over the built-in handling. */
class Tags extends Set<string> {
	readonly label: string;

	constructor(label: string, values: Iterable<string> = []) {
		super(values);
		this.label = label;
	}

	[builderClone](): Tags {
		return new Tags(this.label, this);
	}
}

type Invoice = {
	total: Money;
	lines?: Money[];
	currency?: Currency;
	tags?: Tags;
};

class InvoiceBuilder extends CeriosAutoBuilder<Invoice>() {
	static create(): InvoiceBuilder {
		return new InvoiceBuilder();
	}
}

class Order {
	total!: Money;

	constructor(data?: Partial<Order>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class OrderBuilder extends CeriosClassAutoBuilder(Order) {
	static create(): OrderBuilder {
		return new OrderBuilder();
	}
}

describe("builderClone - why it exists", () => {
	it("a class with #private state and no copy method comes out unusable", () => {
		// The builder cannot see #private fields, so it cannot detect or prevent this.
		const copy = deepClone({ total: new OpaqueMoney(500) }).total;

		expect(copy).toBeInstanceOf(OpaqueMoney);
		expect(() => copy.cents).toThrow(TypeError);
	});
});

describe("builderClone - deepClone", () => {
	it("uses the class's own method instead of copying field by field", () => {
		const source = new Money(500);
		const copy = deepClone({ total: source }).total;

		expect(copy).toBeInstanceOf(Money);
		expect(copy.cents).toBe(500);
		expect(copy).not.toBe(source);
	});

	it("uses it for a value at the top level, in an array and in a Map", () => {
		expect(deepClone(new Money(1)).cents).toBe(1);
		expect(deepClone([new Money(2)])[0].cents).toBe(2);
		expect(deepClone(new Map([["a", new Money(3)]])).get("a")?.cents).toBe(3);
	});

	it("copies a value referenced twice only once", () => {
		const shared = new Money(500);
		const copy = deepClone({ a: shared, b: shared });

		expect(copy.a).toBe(copy.b);
		expect(copy.a).not.toBe(shared);
	});

	it("lets an immutable class hand itself back", () => {
		const euro = new Currency("EUR");

		expect(deepClone({ currency: euro }).currency).toBe(euro);
	});

	it("prefers the class's own method over the built-in handling of its base class", () => {
		const copy = deepClone({ tags: new Tags("colours", ["red"]) }).tags;

		expect(copy).toBeInstanceOf(Tags);
		expect(copy.label).toBe("colours");
		expect(copy.has("red")).toBe(true);
	});

	it("ignores a property under the symbol that is not a function", () => {
		const source = { name: "x", [builderClone]: "not a method" };
		const copy = deepClone(source);

		expect(copy).not.toBe(source);
		expect(copy.name).toBe("x");
	});
});

describe("builderClone - builders", () => {
	it("builds an object holding a class with #private state", () => {
		const invoice = InvoiceBuilder.create().total(new Money(500)).build();

		expect(invoice.total.cents).toBe(500);
	});

	it("keeps the builder, the value it was given and the built object independent", () => {
		const given = new Money(500);
		const builder = InvoiceBuilder.create().total(given);
		const first = builder.build();

		given.add(1);
		first.total.add(10);

		expect(builder.build().total.cents).toBe(500);
		expect(first.total.cents).toBe(510);
		expect(given.cents).toBe(501);
	});

	it("works through seed data, from(), clone() and buildPartial()", () => {
		const seeded = new InvoiceBuilder({ total: new Money(1) });
		const fromExisting = InvoiceBuilder.from({ total: new Money(2), lines: [new Money(3)] });

		expect(seeded.buildPartial().total?.cents).toBe(1);
		// Seed data does not count as "set" for the compiler, hence buildUnsafe().
		expect(seeded.clone().buildUnsafe().total.cents).toBe(1);
		expect(fromExisting.build().lines?.[0].cents).toBe(3);
	});

	it("works through the hardening build variants", () => {
		const builder = InvoiceBuilder.create().total(new Money(500));

		expect(builder.buildDeepFrozen().total.cents).toBe(500);
		expect(builder.buildDeepSealed().total.cents).toBe(500);
	});

	it("shares an immutable value that hands itself back", () => {
		const euro = new Currency("EUR");
		const invoice = InvoiceBuilder.create().total(new Money(1)).currency(euro).build();

		expect(invoice.currency).toBe(euro);
		expect(invoice.currency?.code).toBe("EUR");
	});

	it("works on a class builder", () => {
		const order = OrderBuilder.create().total(new Money(500)).build();

		expect(order).toBeInstanceOf(Order);
		expect(order.total.cents).toBe(500);
	});
});

describe("deepCloneState - a state that is not an object", () => {
	it("returns a primitive or null as it is", () => {
		expect(deepCloneState(null)).toBeNull();
		expect(deepCloneState(undefined)).toBeUndefined();
		expect(deepCloneState(1)).toBe(1);
	});
});
