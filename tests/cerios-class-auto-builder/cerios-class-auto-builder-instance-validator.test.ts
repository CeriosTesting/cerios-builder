import { describe, expect, expectTypeOf, it } from "vitest";

import { BuilderExtension } from "../../src/auto-builder-core";
import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder, ClassAutoBuilderBase } from "../../src/cerios-class-auto-builder";
import { CeriosClassBuilder } from "../../src/cerios-class-builder";

type OrderLine = { price: number };

class Order {
	lines!: OrderLine[];
	discount!: number;
	note?: string;

	constructor(data?: Partial<Order>) {
		if (data) {
			Object.assign(this, data);
		}
	}

	get total(): number {
		return this.lines.reduce((sum, line) => sum + line.price, 0) - this.discount;
	}

	isFree(): boolean {
		return this.total === 0;
	}
}

class OrderBuilder extends CeriosClassAutoBuilder(Order) {
	static create(): OrderBuilder {
		return new OrderBuilder();
	}
}

function totalIsNotNegative(order: Order): boolean | string {
	return order.total >= 0 || "Total must not be negative";
}

function captureError(run: () => unknown): unknown {
	try {
		run();
	} catch (error) {
		return error;
	}
	return expect.unreachable("should have thrown");
}

function expectBuilderError(run: () => unknown): CeriosBuilderError {
	const error = captureError(run);
	expect(error).toBeInstanceOf(CeriosBuilderError);
	return error as CeriosBuilderError;
}

abstract class Entity {
	id!: string;
}

class Invoice extends Entity {
	amount!: number;

	constructor(data?: Partial<Invoice>) {
		super();
		if (data) {
			Object.assign(this, data);
		}
	}
}

// oxlint-disable-next-line typescript/explicit-function-return-type -- the return type names the class declared inside; BuilderExtension is applied in the return statement
function EntityBuilderBase<TBuilder extends ClassAutoBuilderBase<Entity>>(Builder: TBuilder) {
	abstract class EntityBuilder extends Builder {
		withIdCheck(): this {
			return this.addInstanceValidator((entity) => entity.id.length > 0 || "Id must not be empty");
		}
	}
	return EntityBuilder as BuilderExtension<TBuilder, EntityBuilder>;
}

class InvoiceBuilder extends EntityBuilderBase(CeriosClassAutoBuilder(Invoice)) {}

describe("addInstanceValidator", () => {
	it("receives the built instance, with its getters and methods", () => {
		const seen: unknown[] = [];

		const order = OrderBuilder.create()
			.lines([{ price: 10 }])
			.discount(10)
			.addInstanceValidator((candidate) => {
				seen.push(candidate instanceof Order, candidate.total, candidate.isFree());
				return true;
			})
			.build();

		expect(seen).toEqual([true, 0, true]);
		expect(order.total).toBe(0);
	});

	it("hands the validator the very instance build() returns", () => {
		let checked: Order | undefined;

		const order = OrderBuilder.create()
			.lines([])
			.discount(0)
			.addInstanceValidator((candidate) => {
				checked = candidate;
				return true;
			})
			.build();

		expect(checked).toBe(order);
	});

	it("reports a failure as a CeriosBuilderError with the message", () => {
		const error = expectBuilderError(() =>
			OrderBuilder.create()
				.addInstanceValidator(totalIsNotNegative)
				.lines([{ price: 10 }])
				.discount(25)
				.build(),
		);

		expect(error.validationErrors).toEqual(["Total must not be negative"]);
		expect(error.missingFields).toEqual([]);
		expect(error.message).toContain("Total must not be negative");
	});

	it("names the validator when it returns false", () => {
		function isFree(order: Order): boolean {
			return order.isFree();
		}

		const error = expectBuilderError(() =>
			OrderBuilder.create()
				.lines([{ price: 5 }])
				.discount(0)
				.addInstanceValidator(isFree)
				.build(),
		);

		expect(error.validationErrors).toEqual(["Validator #0 (isFree) returned false"]);
	});

	it("runs in every build variant that validates, and before the result is frozen", () => {
		const builder = OrderBuilder.create()
			.lines([{ price: 1 }])
			.discount(5)
			.addInstanceValidator(totalIsNotNegative);

		expect(() => builder.build()).toThrow(CeriosBuilderError);
		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow(CeriosBuilderError);
		expect(() => builder.buildFrozen()).toThrow(CeriosBuilderError);
		expect(() => builder.buildDeepFrozen()).toThrow(CeriosBuilderError);
		expect(() => builder.buildSealed()).toThrow(CeriosBuilderError);
		expect(() => builder.buildDeepSealed()).toThrow(CeriosBuilderError);

		const frozenStates: boolean[] = [];
		OrderBuilder.create()
			.lines([])
			.discount(0)
			.addInstanceValidator((candidate) => {
				frozenStates.push(Object.isFrozen(candidate));
				return true;
			})
			.buildDeepFrozen();
		expect(frozenStates).toEqual([false]);
	});

	it("does not run in the build variants that skip runtime validation", () => {
		let calls = 0;
		const builder = OrderBuilder.create()
			.lines([{ price: 1 }])
			.discount(5)
			.addInstanceValidator(() => {
				calls++;
				return "never valid";
			});

		expect(builder.buildUnsafe().total).toBe(-4);
		expect(builder.buildWithoutRuntimeValidation().total).toBe(-4);
		expect(builder.buildPartial()).toEqual({ lines: [{ price: 1 }], discount: 5 });
		expect(calls).toBe(0);
	});

	it("runs after the required-field check and the addValidator() validators have passed", () => {
		const order: string[] = [];
		const builder = new OrderBuilder({}, { requiredFields: ["lines"] })
			.addValidator((values) => {
				order.push("values");
				return values.discount !== 99 || "Discount 99 is not allowed";
			})
			.addInstanceValidator(() => {
				order.push("instance");
				return true;
			});

		const missing = expectBuilderError(() => builder.discount(1).buildWithoutCompileTimeValidation());
		expect(missing.missingFields).toEqual(["lines"]);
		expect(order).toEqual([]);

		const invalid = expectBuilderError(() => builder.lines([]).discount(99).build());
		expect(invalid.validationErrors).toEqual(["Discount 99 is not allowed"]);
		expect(order).toEqual(["values"]);

		builder.lines([]).discount(1).build();
		expect(order).toEqual(["values", "values", "instance"]);
	});

	it("does not hand an instance validator the collected values, or a values validator the instance", () => {
		const received: string[] = [];
		OrderBuilder.create()
			.lines([])
			.discount(0)
			.addValidator((values) => {
				received.push(values instanceof Order ? "values:instance" : "values:plain");
				return true;
			})
			.addInstanceValidator((candidate) => {
				received.push(candidate instanceof Order ? "instance:instance" : "instance:plain");
				return true;
			})
			.build();

		expect(received).toEqual(["values:plain", "instance:instance"]);
	});

	it("is carried through setters, clone(), setRequiredFields() and removals, and does not change the original", () => {
		const base = OrderBuilder.create().lines([{ price: 1 }]);
		const guarded = base.addInstanceValidator(totalIsNotNegative);

		expect(() => guarded.discount(5).note("x").clone().setRequiredFields(["lines"]).build()).toThrow(
			"Total must not be negative",
		);
		expect(() => guarded.discount(5).removeOptionalProperty("note").build()).toThrow("Total must not be negative");
		expect(base.discount(5).build().total).toBe(-4);
	});

	it("numbers a validator by its position among all validators that were added", () => {
		const builder = OrderBuilder.create()
			.lines([{ price: 1 }])
			.discount(0)
			.addValidator(() => true)
			.addInstanceValidator(() => true)
			.addValidator(() => true);

		const third = expectBuilderError(() => builder.addInstanceValidator(() => false).build());
		const fourth = expectBuilderError(() => builder.addValidator(() => false).build());

		expect(third.validationErrors).toEqual(["Validator #3 returned false"]);
		expect(fourth.validationErrors).toEqual(["Validator #3 returned false"]);
	});

	it("reports every failing instance validator", () => {
		const error = expectBuilderError(() =>
			OrderBuilder.create()
				.lines([{ price: 1 }])
				.discount(5)
				.addInstanceValidator(totalIsNotNegative)
				.addInstanceValidator((candidate) => candidate.isFree() || "Order must be free")
				.build(),
		);

		expect(error.validationErrors).toEqual(["Total must not be negative", "Order must be free"]);
	});

	it("keeps the builder type, so a chain stays buildable", () => {
		const builder = OrderBuilder.create().lines([]).discount(0);
		const guarded = builder.addInstanceValidator(() => true);

		expectTypeOf(guarded).toEqualTypeOf(builder);
		expectTypeOf(guarded.build()).toEqualTypeOf<Order>();
		guarded.addInstanceValidator((candidate) => {
			expectTypeOf(candidate).toEqualTypeOf<Order>();
			return true;
		});
	});

	it("is available in a base-builder function", () => {
		const guarded = new InvoiceBuilder().id("").amount(1).withIdCheck();

		expect(() => guarded.build()).toThrow("Id must not be empty");
		expect(new InvoiceBuilder().id("a").amount(1).withIdCheck().build().id).toBe("a");
	});

	it("is not offered on a plain-object builder", () => {
		class PlainBuilder extends CeriosAutoBuilder<{ name: string }>() {}
		const builder = new PlainBuilder();

		// @ts-expect-error - a plain-object builder has no instance to validate
		expect(builder.addInstanceValidator).toBeUndefined();
	});

	it("works on the deprecated CeriosClassBuilder", () => {
		class LegacyOrderBuilder extends CeriosClassBuilder<Order> {
			static create(): LegacyOrderBuilder {
				return new LegacyOrderBuilder(Order);
			}

			lines(value: OrderLine[]): this {
				return this.setProperty("lines", value);
			}

			discount(value: number): this {
				return this.setProperty("discount", value);
			}
		}

		const builder = LegacyOrderBuilder.create().addInstanceValidator(totalIsNotNegative).lines([]).discount(3);

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Total must not be negative");
	});

	it("reports an error thrown by the validator as a failed validation, like addValidator()", () => {
		const builder = OrderBuilder.create().addInstanceValidator(totalIsNotNegative);

		// `lines` is not set, so the `total` getter throws a TypeError inside the validator.
		expect(() => builder.buildUnsafe()).not.toThrow();
		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow(CeriosBuilderError);
		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Validator #0 (totalIsNotNegative) threw:");
	});
});
