import { describe, expect, expectTypeOf, it } from "vitest";

import { CeriosBuilderError } from "../../src/builder-error";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import { DataPropertiesOnly } from "../../src/cerios-class-builder";

// The `construct` option tells a class builder how to make the instance, replacing the rules
// that decide which values to assign after `new Class(data)`.

function captureError(fn: () => unknown): CeriosBuilderError {
	try {
		fn();
	} catch (error) {
		return error as CeriosBuilderError;
	}
	return expect.unreachable("should have thrown");
}

class Point {
	readonly x: number;
	readonly y: number;
	label?: string;

	constructor(x: number, y: number) {
		this.x = x;
		this.y = y;
	}

	length(): number {
		return Math.hypot(this.x, this.y);
	}
}

const constructPoint = (data: Partial<DataPropertiesOnly<Point>>): Point => new Point(data.x ?? 0, data.y ?? 0);

class PointBuilder extends CeriosClassAutoBuilder(Point, { construct: constructPoint }) {}

describe("the construct option", () => {
	it("builds a class whose constructor takes positional arguments", () => {
		const point = new PointBuilder({ x: 3, y: 4 }).label("p").buildUnsafe();

		expect(point).toBeInstanceOf(Point);
		expect(point.length()).toBe(5);
		// Nothing is assigned after construct: the label is not set, because construct ignores it.
		expect(point.label).toBeUndefined();
	});

	it("receives a copy of the collected values", () => {
		const seen: Array<Partial<DataPropertiesOnly<Point>>> = [];
		class SpyBuilder extends CeriosClassAutoBuilder(Point, {
			construct: (data): Point => {
				seen.push(data);
				const point = new Point(data.x ?? 0, data.y ?? 0);
				point.label = data.label;
				(data as { label?: string }).label = "changed by construct";
				return point;
			},
		}) {}
		const builder = new SpyBuilder({ x: 1, y: 2 }).label("a");

		expect(builder.buildUnsafe().label).toBe("a");
		// The second build gets a fresh copy, so the first change did not reach the builder.
		expect(builder.buildUnsafe().label).toBe("a");
		expect(builder.buildPartial().label).toBe("a");
		expect(seen[0]).not.toBe(seen[1]);
	});

	it("runs after the required-field and validator checks, in the unchecked build methods too", () => {
		const order: string[] = [];
		class CheckedBuilder extends CeriosClassAutoBuilder(Point, {
			construct: (data): Point => {
				order.push("construct");
				return new Point(data.x ?? 0, data.y ?? 0);
			},
		}) {}
		const builder = new CheckedBuilder({ x: 1, y: 1 }, { requiredFields: ["x"] }).addValidator(() => {
			order.push("validator");
			return true;
		});

		expect(builder.buildWithoutCompileTimeValidation()).toBeInstanceOf(Point);
		expect(order).toEqual(["validator", "construct"]);
		expect(Object.isFrozen(builder.buildUnsafe())).toBe(false);
	});

	it("counts a value construct supplies toward the runtime required fields", () => {
		class DefaultingBuilder extends CeriosClassAutoBuilder(Point, {
			construct: (data): Point => new Point(data.x ?? 10, data.y ?? 20),
		}) {}

		expect(new DefaultingBuilder(undefined, { requiredFields: ["x", "y"] }).buildWithoutCompileTimeValidation().x).toBe(
			10,
		);
	});

	it("reports the missing fields, with its error as cause, when construct throws while a required field is not set", () => {
		class StrictBuilder extends CeriosClassAutoBuilder(Point, {
			construct: (data): Point => {
				if (data.x === undefined) {
					throw new RangeError("x is required");
				}
				return new Point(data.x, data.y ?? 0);
			},
		}) {}

		const error = captureError(() =>
			new StrictBuilder(undefined, { requiredFields: ["x"] }).buildWithoutCompileTimeValidation(),
		);
		expect(error.code).toBe("MISSING_REQUIRED_FIELDS");
		expect(error.cause).toBeInstanceOf(RangeError);
	});

	it("throws INVALID_OPTIONS when construct returns something that is not an instance of the class", () => {
		class WrongBuilder extends CeriosClassAutoBuilder(Point, {
			construct: (data): Point => ({ x: data.x ?? 0, y: 0 }) as Point,
		}) {}

		const error = captureError(() => new WrongBuilder({ x: 1 }).buildUnsafe());
		expect(error).toBeInstanceOf(CeriosBuilderError);
		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toContain("Point");
	});

	it.each([
		["undefined", (): unknown => undefined],
		["a plain object", (): unknown => ({ x: 1, y: 2 })],
		["a plain object", (): unknown => Object.create(null) as unknown],
		["an instance of Date", (): unknown => new Date(0)],
		["an instance of an anonymous class", (): unknown => new (class {})()],
		["an instance of an anonymous class", (): unknown => Object.create(Object.create(null)) as unknown],
	])("names what construct returned instead (%s)", (received, construct) => {
		class WrongBuilder extends CeriosClassAutoBuilder(Point, { construct: construct as () => Point }) {}

		expect(captureError(() => new WrongBuilder().buildUnsafe()).message).toBe(
			`The construct option of the Point builder returned ${received}, not an instance of Point.`,
		);
	});

	it("accepts an abstract class when construct makes a subclass instance", () => {
		abstract class Shape {
			name!: string;
			abstract area(): number;
		}
		class Square extends Shape {
			side!: number;
			area(): number {
				return this.side ** 2;
			}
		}
		class ShapeBuilder extends CeriosClassAutoBuilder(Shape, {
			construct: (data): Shape => Object.assign(new Square(), { side: 2 }, data),
		}) {}

		const shape = new ShapeBuilder().name("sq").build();
		expect(shape).toBeInstanceOf(Square);
		expect(shape.area()).toBe(4);
	});

	it("keeps from() and clone() working", () => {
		class Labelled extends Point {
			get description(): string {
				return `${this.x},${this.y}`;
			}
		}
		class LabelledBuilder extends CeriosClassAutoBuilder(Labelled, {
			construct: (data): Labelled => new Labelled(data.x ?? 0, data.y ?? 0),
		}) {}

		const builder = LabelledBuilder.from(new Labelled(5, 6));
		expect(builder.clone().build().description).toBe("5,6");
	});

	it("passes a value for a getter to construct, from seed data or setProperty", () => {
		class Money {
			readonly #cents: number;

			constructor(cents: number) {
				this.#cents = cents;
			}

			get cents(): number {
				return this.#cents;
			}
		}
		class MoneyBuilder extends CeriosClassAutoBuilder(Money, { construct: (data) => new Money(data.cents ?? 0) }) {}
		const untyped = new MoneyBuilder() as unknown as { setProperty(key: string, value: unknown): MoneyBuilder };

		expect(new MoneyBuilder({ cents: 500 }).build().cents).toBe(500);
		expect(untyped.setProperty("cents", 250).build().cents).toBe(250);
	});

	it("still rejects a value for a getter without construct, where it would be assigned", () => {
		class Temperature {
			celsius = 0;

			constructor(data?: Partial<Temperature>) {
				Object.assign(this, data);
			}

			get fahrenheit(): number {
				return this.celsius * 1.8 + 32;
			}
		}
		class TemperatureBuilder extends CeriosClassAutoBuilder(Temperature) {}
		const untyped = new TemperatureBuilder() as unknown as { setProperty(key: string, value: unknown): unknown };

		expect(captureError(() => untyped.setProperty("fahrenheit", 50)).code).toBe("READ_ONLY_ACCESSOR");
		expect(captureError(() => new TemperatureBuilder({ fahrenheit: 50 })).code).toBe("READ_ONLY_ACCESSOR");
	});

	it("accepts a class with a private or protected constructor", () => {
		class Token {
			private constructor(readonly value: string) {}

			static of(value: string): Token {
				return new Token(value);
			}
		}
		class Guarded {
			protected constructor(readonly level: number) {}

			static at(level: number): Guarded {
				return new Guarded(level);
			}
		}
		class TokenBuilder extends CeriosClassAutoBuilder(Token, { construct: (data) => Token.of(data.value ?? "") }) {}
		class GuardedBuilder extends CeriosClassAutoBuilder(Guarded, {
			construct: (data) => Guarded.at(data.level ?? 1),
		}) {}

		expect(new TokenBuilder({ value: "t" }).build().value).toBe("t");
		expect(new GuardedBuilder().build().level).toBe(1);
	});
});

describe("the construct option's types", () => {
	it("is required for a class whose constructor does not take the data object", () => {
		// @ts-expect-error - Point's constructor takes (x, y), so the builder needs construct
		CeriosClassAutoBuilder(Point);

		expectTypeOf(CeriosClassAutoBuilder(Point, { construct: constructPoint })).toBeObject();
	});

	it("gives construct the data properties and requires it to return the class", () => {
		CeriosClassAutoBuilder(Point, {
			construct: (data) => {
				expectTypeOf(data).toEqualTypeOf<Partial<DataPropertiesOnly<Point>>>();
				return new Point(1, 2);
			},
		});
		// @ts-expect-error - construct has to return a Point
		CeriosClassAutoBuilder(Point, { construct: () => ({ x: 1 }) });
	});
});

describe("the runtime class behind a construct option", () => {
	it("is shared by calls with the same construct function", () => {
		expect(CeriosClassAutoBuilder(Point, { construct: constructPoint })).toBe(
			CeriosClassAutoBuilder(Point, { construct: constructPoint }),
		);
	});

	it("differs between construct functions, and from the class without the option", () => {
		class Plain {
			name?: string;

			constructor(data?: Partial<Plain>) {
				Object.assign(this, data);
			}
		}
		const makePlain = (data: Partial<DataPropertiesOnly<Plain>>): Plain => new Plain(data);

		expect(CeriosClassAutoBuilder(Plain, { construct: makePlain })).not.toBe(
			CeriosClassAutoBuilder(Plain, { construct: (data) => new Plain(data) }),
		);
		expect(CeriosClassAutoBuilder(Plain, { construct: makePlain })).not.toBe(CeriosClassAutoBuilder(Plain));
		expect(CeriosClassAutoBuilder(Plain, {})).toBe(CeriosClassAutoBuilder(Plain));
	});
});

describe("invalid options", () => {
	it("throws INVALID_OPTIONS for an unknown option or a construct that is not a function", () => {
		const unknownOption = captureError(() =>
			// @ts-expect-error - not an option
			CeriosClassAutoBuilder(Point, { construct: constructPoint, create: constructPoint }),
		);
		expect(unknownOption.code).toBe("INVALID_OPTIONS");
		expect(unknownOption.message).toContain('"create"');

		const notAFunction = captureError(() =>
			// @ts-expect-error - construct has to be a function
			CeriosClassAutoBuilder(Point, { construct: "new" }),
		);
		expect(notAFunction.code).toBe("INVALID_OPTIONS");
	});

	it("throws INVALID_OPTIONS for a class passed as construct, which cannot be called without new", () => {
		const error = captureError(() =>
			// @ts-expect-error - construct is a function that makes the instance, not the class
			CeriosClassAutoBuilder(Point, { construct: Point }),
		);
		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toBe(
			"Invalid CeriosClassAutoBuilder options: construct must be a function that makes the instance, such as (data) => new Point(...), but received the class Point itself. The options are { construct?: (data) => instance }.",
		);
	});

	it.each([
		[null, "expected an object but received null"],
		[42, "expected an object but received number"],
		[{ a: 1, b: 2 }, 'unknown keys "a", "b"'],
		[{ construct: null }, "construct must be a function but received null"],
	])("names the problem with %j", (options, problem) => {
		const error = captureError(() =>
			CeriosClassAutoBuilder(Point, options as unknown as { construct: typeof constructPoint }),
		);
		expect(error.code).toBe("INVALID_OPTIONS");
		expect(error.message).toBe(
			`Invalid CeriosClassAutoBuilder options: ${problem}. The options are { construct?: (data) => instance }.`,
		);
	});
});
