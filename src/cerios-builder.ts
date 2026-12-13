import {
	BuildableThis,
	assertSafeKey,
	assertValidator,
	deepClone,
	deepCloneState,
	deepHarden,
	findMissingRequiredFields,
	pickRequiredRoots,
	toRequiredPaths,
} from "./auto-builder-core";
import { ValidatorFailures, runValidatorsAgainst, throwIfInvalid } from "./builder-error";
import { BuilderState, StoredValidator, forkBuilder, stateOf } from "./builder-state";
import {
	BuilderTargetMarker,
	DeepReadonly,
	IsTypeInList,
	MaxPathDepth,
	OptionalKeys,
	PathLeaf,
	PathStep,
	RemovedRequiredProperties,
	RequiredFieldsRecord,
	RequiredKeys,
	SettableOfMarker,
	SettableKeysOf,
	UnionToIntersection,
	WithRemovedRequiredProperties,
} from "./types";

/**
 * Unique symbol used internally to brand types and track which properties have been set in the builder's type.
 *
 * @internal
 */
declare const __brand: unique symbol;

/**
 * The brand that records, at the type level, which properties a builder has set: a builder
 * with `InternalBuilderBrand<Pick<User, "id">>` has `id` set. It exists only in types.
 *
 * Prefer `BuilderWith` for return types; name the brand itself only when you need to
 * intersect it yourself.
 */
export type InternalBuilderBrand<T> = { [__brand]: T };

type RootFromPath<P extends string> = P extends `${infer K}.${string}` ? K : P;

type StepKey<T extends object, S extends keyof T | Path<T>> = S extends keyof T
	? S
	: Extract<RootFromPath<S & string>, keyof T>;

/**
 * What a setter returns: the same builder, now remembering that property `S` is set.
 *
 * You see this in hovers and in build errors - `BuilderWithProperty<UserBuilder, User, "id">`
 * reads as "a UserBuilder with `id` set". Chained setters nest:
 * `BuilderWithProperty<BuilderWithProperty<UserBuilder, User, "id">, User, "name">` has both
 * `id` and `name` set. You don't need to write this type yourself; to annotate your own
 * methods, use `BuilderWith<this, "key", YourBuilder>`.
 *
 * Supports both root keys ("name") and dot-notation paths ("address.street"); a path counts
 * as setting its root property. Class builders' setters return this type too.
 *
 * @template B - The builder before the property was set
 * @template T - The type being built
 * @template S - The property (or path) that was set
 */
export type BuilderWithProperty<B, T extends object, S extends keyof T | Path<T>> = B &
	InternalBuilderBrand<Pick<T, StepKey<T, S>>>;

/**
 * Brands T's writable state one key at a time and intersects the results, matching the shape
 * that chaining single-key `BuilderWithProperty` applications actually produces - rather than one
 * `Pick` over the whole key union. The two are structurally equivalent for concrete types, but
 * not always provably assignable to each other when compared against an unresolved polymorphic
 * `this`, which is what `BuilderWith` is typically instantiated with. Used by `BuilderWith`
 * only - `BuilderWithProperty` keeps the plain single-`Pick` formula above, since code uses it
 * with a still-generic key parameter (`BuilderWithProperty<this, T, K>`) far more often than
 * with an explicit key union, and the plain formula is the one that stays comparable against a
 * deferred `K`.
 * @internal
 */
type BuilderWithBrand<T extends object, K extends keyof T> = [K] extends [never]
	? InternalBuilderBrand<Pick<T, never>>
	: UnionToIntersection<K extends unknown ? InternalBuilderBrand<Pick<T, K>> : never>;

/**
 * Extracts the target type built by any builder type.
 *
 * Auto builders (`CeriosAutoBuilder<T>()`) declare their instance type as
 * `AutoBuilderApi<T> & AutoSetters<T>`, which is not assignable to the internal
 * `CeriosBuilder<T>` (its `protected _actual` only matches when it originates from the same
 * declaration), so they are matched structurally on `buildUnsafe`.
 *
 * @internal
 */
type BuilderTargetOf<B> =
	B extends CeriosBuilder<infer T> ? T : B extends { buildUnsafe(): infer T } ? (T extends object ? T : never) : never;

/**
 * The return type of a builder factory or custom builder method, expressed in terms of
 * the builder itself: the target type is derived from the builder, so you only name the
 * builder and the keys the method sets.
 *
 * Works for both auto builders. On a class builder (`CeriosClassAutoBuilder(Person)`) the keys
 * are its data properties, and leaving them out means every data property that has a setter:
 * never a method, a `readonly` field or a getter.
 *
 * Without keys it means what `build()` checks: a builder with every required property set.
 * That form also works in an instance method, as `BuilderWith<this>`. When such a method misses
 * a property, TypeScript cannot name it there: the error ends in "'this[unique symbol]' could be
 * instantiated with an arbitrary type". The same check on the class (`BuilderWith<YourBuilder>`)
 * names it.
 *
 * Use root keys only. A method that changes a nested value sets its *root* property, so a
 * method updating `meta.note` through `this.meta({ ... })` returns `BuilderWith<this, "meta">`.
 *
 * In an instance method, add the builder class as a third argument -
 * `BuilderWith<this, "city", AddressBuilder>`. `BuilderWith<this, "city">` describes the same
 * type, but editors cannot list property names for `this`; the class is where they look them
 * up instead, so the keys autocomplete inside the quotes.
 *
 * @template B - The builder type returned (a concrete builder class, or `this` inside a method)
 * @template S - The keys this method sets. Omit to mean "every key" (fully buildable); for a
 * class builder, every data property that has a setter.
 * @template KeysFrom - The builder class whose properties `S` is checked against and suggested
 * from. Defaults to `B`; pass the class when `B` is `this`, which `B` must extend.
 *
 * @example
 * ```typescript
 * class AddressBuilder extends CeriosAutoBuilder<Address>() {
 *   static create(): AddressBuilder { return new AddressBuilder({}); }
 *   static createWithDefaults(): BuilderWith<AddressBuilder, "country"> {
 *     return AddressBuilder.create().country("NL");
 *   }
 *   static createComplete(): BuilderWith<AddressBuilder> { ... }
 *
 *   inRotterdam(): BuilderWith<this, "city", AddressBuilder> { return this.city("Rotterdam"); }
 *   complete(): BuilderWith<this> { return this.country("NL").street("Main St").city("Rotterdam"); }
 * }
 * ```
 */
export type BuilderWith<
	B extends KeysFrom,
	S extends keyof SettableOfMarker<KeysFrom> | EveryProperty = EveryProperty,
	KeysFrom extends BuilderTargetMarker<object> = B,
> = B &
	([S] extends [EveryProperty]
		? InternalBuilderBrand<SettableOfMarker<KeysFrom>>
		: BuilderWithBrand<SettableOfMarker<KeysFrom>, Exclude<S, EveryProperty>>);

/**
 * Unique symbol behind {@link EveryProperty}.
 * @internal
 */
declare const __everyProperty: unique symbol;

/**
 * The keys `BuilderWith` uses when none are given: every property a setter can set. A marker
 * instead of the key union, because the key union of `this` (in an instance method) cannot be
 * listed, so `BuilderWith<this>` never compiled. The properties themselves can be read from
 * `this`: see {@link SettableOfMarker}.
 * @internal
 */
type EveryProperty = typeof __everyProperty;

/**
 * The return type of a custom builder method that removes properties - the counterpart of
 * {@link BuilderWith}. Use it to annotate a method that wraps `removeRequiredProperty` and/or
 * `removeOptionalProperty`, typically a negative-test helper.
 *
 * List every key the method removes, required or optional:
 * - A removed **required** key keeps the compile-time-checked build variants (`build()`,
 *   `buildFrozen()`, ...) unavailable on the result, exactly as `removeRequiredProperty` does;
 *   their error lists the removed key. Use `buildUnsafe()` or `buildPartial()` instead.
 * - A removed **optional** key changes nothing at the type level, exactly as
 *   `removeOptionalProperty` does; listing it only documents what the method does.
 *
 * As with `BuilderWith`, start with `this` in an instance method (so everything set earlier in
 * the chain is kept) and end with the builder class, so the keys autocomplete inside the quotes.
 *
 * Works for both auto builders.
 *
 * @template B - The builder type returned (a concrete builder class, or `this` inside a method)
 * @template S - The keys this method removes
 * @template KeysFrom - The builder class whose properties `S` is checked against and suggested
 * from. Defaults to `B`; pass the class when `B` is `this`, which `B` must extend.
 *
 * @example
 * ```typescript
 * class UserBuilder extends CeriosAutoBuilder<User>() {
 *   withoutName(): BuilderWithout<this, "name", UserBuilder> {
 *     return this.removeRequiredProperty("name");
 *   }
 * }
 *
 * UserBuilder.from(validUser).withoutName().buildUnsafe(); // build() would not compile
 * ```
 */
export type BuilderWithout<
	B extends KeysFrom,
	S extends keyof SettableOfMarker<KeysFrom>,
	KeysFrom extends BuilderTargetMarker<object> = B,
> = WithRemovedRequiredProperties<B, Extract<S, RequiredKeys<SettableOfMarker<KeysFrom>>>>;

type BuilderBaseFromFactoryReturn<R> = R extends (infer B) & InternalBuilderBrand<unknown> ? B : R;

type BuilderTargetFromFactoryReturn<R> = BuilderTargetOf<BuilderBaseFromFactoryReturn<R>>;

/**
 * Helper type for composition callbacks based on a builder factory method.
 *
 * This infers both the callback input type (including presets/defaults) and the
 * fully-buildable output type directly from the factory return type. Works for a class
 * builder's factory too, where "fully buildable" means every data property is set.
 *
 * @template F - A builder factory function type (for example: `typeof MyBuilder.createWithDefaults`)
 */
export type BuilderComposerFromFactory<F extends (...args: never[]) => unknown> = (
	builder: ReturnType<F>,
) => BuilderWithProperty<
	BuilderBaseFromFactoryReturn<ReturnType<F>>,
	BuilderTargetFromFactoryReturn<ReturnType<F>>,
	Extract<
		SettableKeysOf<BuilderBaseFromFactoryReturn<ReturnType<F>> & BuilderTargetMarker<object>>,
		keyof BuilderTargetFromFactoryReturn<ReturnType<F>>
	>
>;

/**
 * Helper type to represent a path through an object structure
 * Handles optional properties by unwrapping them with NonNullable
 *
 * A path stops at a mutable array (a read-only array or tuple is walked into, so
 * `"lines.0"` and `"lines.0.sku"` work, see {@link PathStep}), at a built-in value ({@link PathLeaf}), at a type that is already
 * on the path (a self-reference such as `parent?: Category`), and at {@link MaxPathDepth}
 * levels. Without the last two, a self-referencing type recursed without end and the builder
 * class failed to compile with TS2589.
 *
 * @template T - The object type at the current level
 * @template Seen - The object types on the path so far, T last
 */
type PathImpl<T, Seen extends unknown[] = [T], K extends keyof T = keyof T> = K extends string | number
	? NonNullable<T[K]> extends object
		? NonNullable<T[K]> extends Array<unknown> | PathLeaf
			? K
			: Seen["length"] extends MaxPathDepth
				? K
				: IsTypeInList<NonNullable<T[K]>, Seen> extends true
					? K
					: K | `${K}.${PathImpl<PathStep<NonNullable<T[K]>>, [...Seen, NonNullable<T[K]>]> & (string | number)}`
		: K
	: never;

/**
 * The valid dot-notation paths through T: every root key, and every nested key reachable
 * through object-typed properties (`"address"`, `"address.city"`).
 *
 * A path continues into a read-only array or tuple by its elements (`"lines.0"`, `"lines.0.sku"`),
 * not its methods. It does not continue into a mutable array, into a built-in value such as `Date`, `Map` or `Set`,
 * or back into a type it already passed through: for `interface Category { parent?: Category }`
 * the paths are `"parent"` and the other root keys, not `"parent.parent"`.
 *
 * @template T - The type being built
 */
export type Path<T> = PathImpl<T>;

/**
 * Merged declaration giving every `CeriosBuilder` the phantom target marker, so
 * `BuilderWith<this, K>` can resolve what the builder builds. Adds no runtime members.
 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging -- phantom type-only marker, no runtime members
export interface CeriosBuilder<T extends object> extends BuilderTargetMarker<T> {}

/**
 * The runtime base of {@link CeriosAutoBuilder}: the validation, copy-on-write and build logic
 * of an object builder. Not exported from the package; the generated setters and the public
 * API types live in `cerios-auto-builder.ts`.
 *
 * Holds no state of its own and has no internal members: the state is kept by
 * `builder-state.ts` and the helpers are module functions, so every name on a builder is either
 * a public method or free for a generated setter.
 *
 * @internal
 */
export abstract class CeriosBuilder<T extends object> {
	/**
	 * Sets the runtime-validated required field paths. Copy-on-write, like every method here.
	 *
	 * @param fields - Dot-notation paths, or an exhaustive {@link RequiredFieldsRecord}
	 * @returns A new builder with these required fields
	 */
	setRequiredFields(fields: ReadonlyArray<Path<T>> | RequiredFieldsRecord<T>): this {
		return forkBuilder<this, BuilderState<T>>(this, { requiredFields: new Set<string>(toRequiredPaths(fields)) });
	}

	/**
	 * Adds a custom validator that runs during build. It returns `true` when valid, `false` or
	 * an error message when not; a validator that throws counts as failed.
	 *
	 * @param validator - Function that validates the collected values
	 * @returns A new builder with the validator added
	 */
	addValidator(validator: StoredValidator<T>): this {
		assertValidator(validator, "addValidator");
		return forkBuilder<this, BuilderState<T>>(this, { validators: [...objectState<T>(this).validators, validator] });
	}

	/**
	 * Removes an optional property from the builder.
	 *
	 * @param key - The optional property to remove
	 * @returns A new builder without the property
	 */
	removeOptionalProperty<K extends OptionalKeys<T>>(key: K): this {
		const data = { ...objectState<T>(this).data };
		delete data[key];
		return forkBuilder<this, BuilderState<T>>(this, { data });
	}

	/**
	 * Removes a required property from the builder - typically to produce an invalid object
	 * for a negative test. For an optional property, use `removeOptionalProperty`.
	 *
	 * The returned builder can no longer use the compile-time-validated build variants
	 * (`build()`, `buildFrozen()`, ...); use `buildUnsafe()` or `buildPartial()` instead.
	 *
	 * @param key - The required property to remove
	 * @returns A new builder without the property
	 */
	removeRequiredProperty<K extends RequiredKeys<T>>(key: K): this & RemovedRequiredProperties<K> {
		const data = { ...objectState<T>(this).data };
		delete data[key];
		return forkBuilder<this, BuilderState<T>>(this, { data });
	}

	/**
	 * Removes every property that is not one of the builder's runtime required fields. A nested
	 * required path keeps its whole root property.
	 *
	 * @returns A new builder holding only the configured required fields
	 * @throws {CeriosBuilderError} with code `REQUIRED_FIELDS_NOT_CONFIGURED` when the builder has
	 * no configured required fields
	 */
	clearOptionalProperties(): this {
		const state = objectState<T>(this);
		return forkBuilder<this, BuilderState<T>>(this, { data: pickRequiredRoots(state.data, state.requiredFields) });
	}

	/**
	 * Sets one property; every generated setter calls this.
	 *
	 * @param key - The property to set
	 * @param value - Its value, copied on the way in
	 * @returns A new builder with the property set
	 */
	setProperty<K extends keyof T>(key: K, value: T[K]): BuilderWithProperty<this, T, K> {
		assertSafeKey(key);
		const data = {
			...objectState<T>(this).data,
			// Copied on the way in: the caller keeps the original, and changing it later
			// must not change what this builder builds.
			[key]: deepClone(value),
		};
		return forkBuilder<this, BuilderState<T>>(this, { data }) as BuilderWithProperty<this, T, K>;
	}

	/**
	 * Builds the final object with both compile-time and runtime validation.
	 * This is the recommended and safest way to build objects.
	 *
	 * @returns The fully built object of type T
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	build<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): T {
		assertValid<T>(this, "build");
		return snapshot<T>(this);
	}

	/**
	 * Builds the final object with only compile-time validation, skipping runtime checks.
	 *
	 * @returns The fully built object of type T
	 */
	buildWithoutRuntimeValidation<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): T {
		return snapshot<T>(this);
	}

	/**
	 * Builds the final object with only runtime validation, skipping compile-time checks.
	 * Use this when building from external data where compile-time checks aren't possible.
	 *
	 * @returns The fully built object of type T
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildWithoutCompileTimeValidation(): T {
		assertValid<T>(this, "buildWithoutCompileTimeValidation");
		return snapshot<T>(this);
	}

	/**
	 * Builds the final object without any validation (neither compile-time nor runtime).
	 *
	 * @returns The object of type T (may be incomplete)
	 */
	buildUnsafe(): T {
		return snapshot<T>(this);
	}

	/**
	 * Builds a partial object, which may not have all required fields set.
	 *
	 * @returns A copy of the values set so far
	 */
	buildPartial(): Partial<T> {
		// Deep-copied, not returned live: a shallow spread still let a caller reach into a
		// nested object and mutate the builder through it.
		return deepCloneState(objectState<T>(this).data);
	}

	/**
	 * Creates a new builder from an existing object, with every property counted as set.
	 *
	 * @param instance - The existing object to create a builder from (deep-cloned)
	 * @returns A new builder initialized with the object's data
	 */
	// The subclass must declare a public constructor. TypeScript has no way to write "a
	// constructor that may be protected" in a `this` constraint; the auto builders avoid this
	// only because their `from` is a declared type rather than a real class static.
	static from<T extends object, B extends new (data: Partial<T>) => unknown>(
		this: B,
		instance: T,
	): InstanceType<B> & InternalBuilderBrand<T>;
	static from<T extends object, B extends new (data: Partial<T>) => unknown>(this: B, instance: T): InstanceType<B> {
		return new this(deepCloneState(instance)) as InstanceType<B>;
	}

	/**
	 * Creates an independent copy of the builder.
	 *
	 * @returns A new builder with the same state
	 */
	clone(): this {
		return forkBuilder<this, BuilderState<T>>(this, { data: deepCloneState(objectState<T>(this).data) });
	}

	/**
	 * Builds and shallowly freezes the final object, with both compile-time and runtime validation.
	 *
	 * @returns The frozen object
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildFrozen<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): Readonly<T> {
		assertValid<T>(this, "buildFrozen");
		return Object.freeze(snapshot<T>(this));
	}

	/**
	 * Builds and deeply freezes the final object, with both compile-time and runtime validation.
	 *
	 * @returns The deeply frozen object
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildDeepFrozen<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): DeepReadonly<T> {
		assertValid<T>(this, "buildDeepFrozen");
		return deepHarden(snapshot<T>(this), "freeze") as DeepReadonly<T>;
	}

	/**
	 * Builds and shallowly seals the final object, with both compile-time and runtime validation.
	 *
	 * @returns The sealed object
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildSealed<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): T {
		assertValid<T>(this, "buildSealed");
		return Object.seal(snapshot<T>(this));
	}

	/**
	 * Builds and deeply seals the final object, with both compile-time and runtime validation.
	 *
	 * @returns The deeply sealed object
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildDeepSealed<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): T {
		assertValid<T>(this, "buildDeepSealed");
		return deepHarden(snapshot<T>(this), "seal");
	}
}

/**
 * The state of an object builder. Takes `unknown` because the validated build variants type
 * their `this` as {@link BuildableThis}, which hides the class members.
 * @internal
 */
function objectState<T extends object>(builder: unknown): BuilderState<T> {
	return stateOf<BuilderState<T>>(builder);
}

/**
 * Runs both runtime checks, throwing on the first failure: the required fields, then the
 * validators. Shared by all six validating build variants, so the error names the method the
 * caller invoked.
 *
 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
 * @internal
 */
function assertValid<T extends object>(builder: unknown, methodName: string): void {
	const state = objectState<T>(builder);
	throwIfInvalid(methodName, findMissingRequiredFields(state.data, [...(state.requiredFields ?? [])]), () =>
		runValidators(state),
	);
}

/**
 * Runs all custom validators and returns any error messages.
 * @internal
 */
function runValidators<T extends object>(state: BuilderState<T>): ValidatorFailures {
	if (state.validators.length === 0) {
		return runValidatorsAgainst(state.validators, state.data);
	}
	// A copy, not the live state: a validator that changes what it is given (sorting an
	// array in place is enough) must not change the builder.
	return runValidatorsAgainst(state.validators, deepCloneState(state.data));
}

/**
 * The built value as a deep copy. Every build variant goes through this, so the caller never
 * holds the builder's state: mutating the result, or freezing it, leaves the builder alone.
 * @internal
 */
function snapshot<T extends object>(builder: unknown): T {
	return deepCloneState(objectState<T>(builder).data) as T;
}
