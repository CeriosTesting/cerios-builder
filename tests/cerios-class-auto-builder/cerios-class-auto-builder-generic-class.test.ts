import { describe, expect, expectTypeOf, it } from "vitest";

import { CeriosClassAutoBuilder, ClassAutoBuilderConstructor } from "../../src/cerios-class-auto-builder";

// A generic class whose constructor takes data that mentions its type parameter: TypeScript
// cannot choose the type parameter, and infers the class type as `object`. Without a check the
// builder silently has no setters.

class Box<T> {
	value!: T;

	constructor(data?: Partial<Box<T>>) {
		Object.assign(this, data);
	}
}

class Pair<A, B> {
	constructor(
		public first: A,
		public second: B,
	) {}
}

// oxlint-disable-next-line typescript/no-explicit-any -- the type a generic class has without its type arguments
type PairOfAny = Pair<any, any>;

class Tagged<T> {
	tag?: T;
}

// @ts-expect-error - the class type could not be inferred: pass it as a type argument
class InferredBoxBuilder extends CeriosClassAutoBuilder(Box) {}

class NumberBoxBuilder extends CeriosClassAutoBuilder<Box<number>>(Box) {}

class NumberPairBuilder extends CeriosClassAutoBuilder<Pair<number, string>>(Pair, {
	construct: (data) => new Pair(data.first ?? 0, data.second ?? ""),
}) {}

class TaggedBuilder extends CeriosClassAutoBuilder(Tagged) {}

describe("CeriosClassAutoBuilder with a generic class", () => {
	it("is a compile error when the class type could not be inferred", () => {
		expectTypeOf(CeriosClassAutoBuilder(Box)).toEqualTypeOf<{
			readonly "Pass the class type as a type argument, e.g. CeriosClassAutoBuilder<Box<number>>(Box)": never;
		}>();
		// The runtime is unchanged: only the compile-time result is the error.
		expect(new InferredBoxBuilder()).toBeInstanceOf(CeriosClassAutoBuilder(Box as never));
	});

	it("has the setters once the class type is passed as a type argument", () => {
		const box = new NumberBoxBuilder().value(1).build();

		expect(box).toBeInstanceOf(Box);
		expect(box.value).toBe(1);
		expectTypeOf(box.value).toEqualTypeOf<number>();
	});

	it("has the setters with construct, once the class type is passed", () => {
		const pair = new NumberPairBuilder().first(1).second("a").build();

		expect(pair).toEqual(new Pair(1, "a"));
		expectTypeOf(pair.second).toEqualTypeOf<string>();
	});

	it("types the setters any with construct and no type argument: the type parameters come from the prototype", () => {
		expectTypeOf(CeriosClassAutoBuilder(Pair, { construct: () => new Pair(1, 2) })).toEqualTypeOf<
			ClassAutoBuilderConstructor<PairOfAny>
		>();
	});

	it("still infers a generic class whose constructor takes no data", () => {
		expect(new TaggedBuilder().tag("x").build().tag).toBe("x");
	});
});
