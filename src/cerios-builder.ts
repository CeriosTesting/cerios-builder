import {
	BuildableThis,
	assertSafeKey,
	deepClone,
	deepCloneState,
	deepHarden,
	findMissingRequiredFields,
	pickRequiredRoots,
	toRequiredPaths,
} from "./auto-builder-core";
import { ValidatorFailures, runValidatorsAgainst, throwIfInvalid } from "./builder-error";
import {
	BuilderTargetMarker,
	DeepReadonly,
	IsTypeInList,
	MaxPathDepth,
	OptionalKeys,
	PathLeaf,
	RemovedRequiredProperties,
	RequiredFieldsRecord,
	RequiredKeys,
	TargetOfMarker,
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
 * Internal brand for builder type-state tracking.
 * Prefer `BuilderWith` in public APIs.
 * @internal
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
 * as setting its root property.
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
 * Use root keys only. A method that changes a nested value sets its *root* property, so a
 * method updating `meta.note` through `this.meta({ ... })` returns `BuilderWith<this, "meta">`.
 *
 * In an instance method, add the builder class as a third argument -
 * `BuilderWith<this, "city", AddressBuilder>`. `BuilderWith<this, "city">` describes the same
 * type, but editors cannot list property names for `this`; the class is where they look them
 * up instead, so the keys autocomplete inside the quotes.
 *
 * @template B - The builder type returned (a concrete builder class, or `this` inside a method)
 * @template S - The keys this method sets. Omit to mean "every key" (fully buildable).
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
 * }
 * ```
 */
export type BuilderWith<
	B extends KeysFrom,
	S extends keyof TargetOfMarker<KeysFrom> = keyof TargetOfMarker<B>,
	KeysFrom extends BuilderTargetMarker<object> = B,
> = B & BuilderWithBrand<TargetOfMarker<KeysFrom>, S>;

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
	S extends keyof TargetOfMarker<KeysFrom>,
	KeysFrom extends BuilderTargetMarker<object> = B,
> = WithRemovedRequiredProperties<B, Extract<S, RequiredKeys<TargetOfMarker<KeysFrom>>>>;

type BuilderBaseFromFactoryReturn<R> = R extends (infer B) & InternalBuilderBrand<unknown> ? B : R;

type BuilderTargetFromFactoryReturn<R> = BuilderTargetOf<BuilderBaseFromFactoryReturn<R>>;

/**
 * Helper type for composition callbacks based on a builder factory method.
 *
 * This infers both the callback input type (including presets/defaults) and the
 * fully-buildable output type directly from the factory return type.
 *
 * @template F - A builder factory function type (for example: `typeof MyBuilder.createWithDefaults`)
 */
export type BuilderComposerFromFactory<F extends (...args: never[]) => unknown> = (
	builder: ReturnType<F>,
) => BuilderWithProperty<
	BuilderBaseFromFactoryReturn<ReturnType<F>>,
	BuilderTargetFromFactoryReturn<ReturnType<F>>,
	keyof BuilderTargetFromFactoryReturn<ReturnType<F>>
>;

/**
 * Helper type to represent a path through an object structure
 * Handles optional properties by unwrapping them with NonNullable
 *
 * A path stops at a mutable array (a read-only array or tuple is walked into, so
 * `"lines.0.sku"` works), at a built-in value ({@link PathLeaf}), at a type that is already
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
					: K | `${K}.${PathImpl<NonNullable<T[K]>, [...Seen, NonNullable<T[K]>]> & string}`
		: K
	: never;

/**
 * The valid dot-notation paths through T: every root key, and every nested key reachable
 * through object-typed properties (`"address"`, `"address.city"`).
 *
 * A path does not continue into an array, into a built-in value such as `Date`, `Map` or `Set`,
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
 * The runtime base of {@link CeriosAutoBuilder}: the state, validation, copy-on-write and build
 * logic of an object builder. Not exported from the package; the generated setters and the
 * public API types live in `cerios-auto-builder.ts`.
 *
 * @internal
 */
export abstract class CeriosBuilder<T extends object> {
	/**
	 * Instance-level required fields that can be populated dynamically.
	 * This allows adding required fields at runtime via the setRequiredFields method.
	 * `undefined` until required fields are configured, which `clearOptionalProperties()` tells
	 * apart from an empty list.
	 * @private
	 */
	private _requiredFields: Set<string> | undefined;

	/**
	 * Custom validators that run during build.
	 * @private
	 */
	private _validators: Array<(obj: Partial<T>) => boolean | string> = [];

	/**
	 * Sets the required fields for this builder instance.
	 * This allows you to dynamically define which fields are required.
	 *
	 * @param fields - Array of dot-notation paths to required fields
	 * @returns The builder instance for chaining
	 *
	 * @example
	 * ```typescript
	 * const builder = new MyBuilder({})
	 *   .setRequiredFields(['path.to.field1', 'path.to.field2'])
	 *   .buildWithoutCompileTimeValidation();
	 * ```
	 */
	setRequiredFields(fields: ReadonlyArray<Path<T>> | RequiredFieldsRecord<T>): this {
		// Copy-on-write like every other method here (and like
		// CeriosClassBuilder.setRequiredFields), so a forked builder cannot retroactively
		// change the required fields of the builder it was forked from.
		return this.instantiateBuilder(this._actual, toRequiredPaths(fields) as ReadonlyArray<Path<T>>, this._validators);
	}

	/**
	 * Adds a custom validator function that will be executed during build.
	 * Validators can return true for valid, false for invalid, or a string error message.
	 * Multiple validators can be added and all will be checked.
	 *
	 * @param validator - Function that validates the partial object
	 * @returns The builder instance for chaining
	 *
	 * @example
	 * ```typescript
	 * const builder = new MyBuilder({})
	 *   .addValidator(obj => obj.age ? obj.age >= 18 : 'Age must be 18 or older')
	 *   .addValidator(obj => obj.email?.includes('@') || 'Invalid email format')
	 *   .setAge(20)
	 *   .setEmail('user@example.com')
	 *   .build();
	 * ```
	 */
	addValidator(validator: (obj: Partial<T>) => boolean | string): this {
		return this.instantiateBuilder(this._actual, this._requiredFields, [...this._validators, validator]);
	}

	/**
	 * Validates that all configured required fields have been set.
	 * @private
	 */
	private validateRequiredFields(): string[] {
		return findMissingRequiredFields(this._actual, [...(this._requiredFields ?? [])]);
	}

	/**
	 * Runs all custom validators and returns any error messages.
	 * @private
	 */
	private runValidators(): ValidatorFailures {
		if (this._validators.length === 0) {
			return runValidatorsAgainst(this._validators, this._actual);
		}
		// A copy, not the live state: a validator that changes what it is given (sorting an
		// array in place is enough) must not change the builder.
		return runValidatorsAgainst(this._validators, deepCloneState(this._actual));
	}

	/**
	 * Removes an optional property from the builder.
	 * Only works with optional properties (those that can be undefined).
	 *
	 * @template K - The optional property key to remove
	 * @param key - The property key to remove
	 * @returns A new builder instance without the specified property
	 *
	 * @example
	 * ```typescript
	 * const builder = new MyBuilder()
	 *   .setName('John')
	 *   .setEmail('john@example.com')
	 *   .removeOptionalProperty('email');
	 * // Email is now removed from the builder
	 * ```
	 */
	removeOptionalProperty<K extends OptionalKeys<T>>(key: K): this {
		const newData = { ...this._actual };
		delete newData[key];
		return this.instantiateBuilder(newData, this._requiredFields, this._validators);
	}

	/**
	 * Removes a required property from the builder - typically to produce an invalid object
	 * for a negative test. For an optional property, use `removeOptionalProperty`.
	 *
	 * The returned builder can no longer use the compile-time-validated build variants
	 * (`build()`, `buildFrozen()`, ...); use `buildUnsafe()` or `buildPartial()` instead.
	 * Setting the property again on the returned builder does not lift that restriction -
	 * build from the builder you had before the removal instead.
	 *
	 * @template K - The required property key to remove
	 * @param key - The property key to remove
	 * @returns A new builder instance without the specified property
	 *
	 * @example
	 * ```typescript
	 * const withoutName = new MyBuilder({})
	 *   .setName('John')
	 *   .setAge(30)
	 *   .removeRequiredProperty('name')
	 *   .buildUnsafe();
	 * ```
	 */
	removeRequiredProperty<K extends RequiredKeys<T>>(key: K): this & RemovedRequiredProperties<K> {
		const newData = { ...this._actual };
		delete newData[key];
		return this.instantiateBuilder(newData, this._requiredFields, this._validators);
	}

	/**
	 * Removes every property that is not one of the builder's runtime required fields - the
	 * fields passed to the constructor or to `setRequiredFields()`. A nested required path keeps
	 * its whole root property.
	 *
	 * "Required" here means that list, not the type: types do not exist at runtime. The call
	 * throws when no required fields are configured; configure an empty list to clear every
	 * property.
	 *
	 * @returns A new builder instance holding only the configured required fields
	 * @throws {CeriosBuilderError} with code `REQUIRED_FIELDS_NOT_CONFIGURED` when the builder has
	 * no configured required fields
	 *
	 * @example
	 * ```typescript
	 * const builder = new MyBuilder()
	 *   .setName('John')      // required
	 *   .setAge(30)           // required
	 *   .setEmail('john@example.com')  // optional
	 *   .setPhone('555-1234')          // optional
	 *   .clearOptionalProperties();
	 * // Only name and age remain
	 * ```
	 */
	clearOptionalProperties(): this {
		// Keep only properties in the required template; a nested path keeps its root object.
		const newData = pickRequiredRoots(this._actual, this._requiredFields);

		return this.instantiateBuilder(newData, this._requiredFields, this._validators);
	}

	/**
	 * Creates a new builder instance. Intended to be called by subclasses.
	 *
	 * @param _actual - The current partial state of the object being built
	 * @param _requiredFields - Optional array of required field paths to preserve across instances
	 * @param _validators - Optional array of validators to preserve across instances
	 * @protected
	 */
	protected constructor(
		protected readonly _actual: Partial<T>,
		_requiredFields?: ReadonlyArray<Path<T>>,
		_validators?: Array<(obj: Partial<T>) => boolean | string>,
	) {
		// Always an own property, also when undefined, like the other internal fields.
		this._requiredFields = _requiredFields === undefined ? undefined : new Set([..._requiredFields] as string[]);
		if (_validators) {
			this._validators = [..._validators];
		}
	}

	/**
	 * Sets a property value and returns a new builder instance with updated type state.
	 * This method is intended to be wrapped by concrete builder methods in subclasses.
	 *
	 * @template K - The property key being set
	 * @param key - The property key to set
	 * @param value - The value to assign to the property
	 * @returns A new builder instance with the property set and type state updated
	 * @protected
	 */
	protected setProperty<K extends keyof T>(key: K, value: T[K]): BuilderWithProperty<this, T, K> {
		assertSafeKey(key);
		return this.instantiateBuilder(
			{
				...this._actual,
				// Copied on the way in: the caller keeps the original, and changing it later
				// must not change what this builder builds.
				[key]: deepClone(value),
			},
			this._requiredFields,
			this._validators,
		) as BuilderWithProperty<this, T, K>;
	}

	/**
	 * Builds the final object with both compile-time and runtime validation.
	 * This is the recommended and safest way to build objects.
	 *
	 * - Compile-time: TypeScript enforces all required properties are set
	 * - Runtime: Validates the configured required fields
	 *
	 * @returns The fully built object of type T
	 * @throws {Error} If any required field is missing at runtime
	 */
	build<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): T {
		const builder = asBuilder<T>(this);
		builder.assertValid("build");

		return builder.snapshot();
	}

	/**
	 * Builds the final object with only compile-time validation, skipping runtime checks.
	 * Use this when you want TypeScript safety but need to skip runtime validation for performance.
	 *
	 * - Compile-time: TypeScript enforces all required properties are set
	 * - Runtime: No validation
	 *
	 * @returns The fully built object of type T
	 */
	buildWithoutRuntimeValidation<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): T {
		return asBuilder<T>(this).snapshot();
	}

	/**
	 * Builds the final object with only runtime validation, skipping compile-time checks.
	 * Use this when building from external data where compile-time checks aren't possible.
	 *
	 * - Compile-time: No TypeScript enforcement
	 * - Runtime: Validates the configured required fields
	 *
	 * @returns The fully built object of type T
	 * @throws {Error} If any required field is missing at runtime
	 */
	buildWithoutCompileTimeValidation(): T {
		this.assertValid("buildWithoutCompileTimeValidation");

		return this.snapshot();
	}

	/**
	 * Builds the final object without any validation (neither compile-time nor runtime).
	 * Use this only when you're certain the object is valid and need maximum performance.
	 *
	 * - Compile-time: No TypeScript enforcement
	 * - Runtime: No validation
	 *
	 * @returns The object of type T (may be incomplete)
	 */
	buildUnsafe(): T {
		return this.snapshot();
	}

	/**
	 * Builds a partial object, which may not have all required fields set.
	 * This is useful for scenarios where you want to inspect or validate the current state before finalizing.
	 *
	 * @returns The partially built object
	 */
	/**
	 * Runs both runtime checks, throwing on the first failure.
	 *
	 * The single copy of what used to be an identical nine-line block in all six validating
	 * build variants. Centralising it is what lets the thrown error name the method the
	 * caller actually invoked instead of always saying "build".
	 *
	 * @param methodName - The build variant being run, used in the error message
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	private assertValid(methodName: string): void {
		throwIfInvalid(methodName, this.validateRequiredFields(), () => this.runValidators());
	}

	/**
	 * Returns the built value as a deep copy.
	 *
	 * Every build variant goes through this. Returning `this._actual` directly - as the
	 * build methods used to - handed the caller the builder's live internal state, so
	 * mutating the result mutated the builder and every object built from it afterwards.
	 * `buildFrozen()` was worse: it froze the builder's own state in place.
	 */
	private snapshot(): T {
		return deepCloneState(this._actual) as T;
	}

	/**
	 * The single construction seam used by every copy-on-write method. The auto builder builds
	 * the copy without invoking a constructor at all: users write `constructor(data?)`, which
	 * would drop the required fields and validators.
	 *
	 * @param data - The state for the new builder
	 * @param requiredFields - Required field paths to carry over
	 * @param validators - Validators to carry over
	 * @returns A new builder instance of the same concrete type
	 */
	protected abstract instantiateBuilder(
		data: Partial<T>,
		requiredFields: ReadonlyArray<Path<T>> | ReadonlySet<string> | undefined,
		validators: Array<(obj: Partial<T>) => boolean | string>,
	): this;

	buildPartial(): Partial<T> {
		// Deep-copied, not returned live: a shallow spread still let a caller reach into a
		// nested object and mutate the builder through it.
		return deepCloneState(this._actual);
	}

	/**
	 * Creates a new builder instance from an existing object.
	 * This is useful for creating builders from existing instances to modify them.
	 *
	 * @param instance - The existing object to create a builder from
	 * @returns A new builder instance initialized with the object's data
	 *
	 * @example
	 * ```typescript
	 * const existingPerson = { name: 'John', age: 30 };
	 * const builder = MyBuilder.from(existingPerson);
	 * const updated = builder.setAge(31).build();
	 * ```
	 */
	// The brand marks every property as set, matching `AutoBuilderConstructor.from`: seeding
	// from a complete object yields a buildable builder, so callers no longer have to fall
	// back to `buildUnsafe()`.
	//
	// The subclass must declare a public constructor. TypeScript has no way to write "a
	// constructor that may be protected" in a `this` constraint, so widening to
	// `abstract new` does not help - the auto builders avoid this only because their `from`
	// is a declared type rather than a real class static.
	static from<T extends object, B extends new (data: Partial<T>) => unknown>(
		this: B,
		instance: T,
	): InstanceType<B> & InternalBuilderBrand<T>;
	static from<T extends object, B extends new (data: Partial<T>) => unknown>(this: B, instance: T): InstanceType<B> {
		const clonedData = deepCloneState(instance);
		return new this(clonedData) as InstanceType<B>;
	}

	/**
	 * Creates a clone of the current builder instance.
	 * The clone has the same state but is independent - changes to one won't affect the other.
	 *
	 * @returns A new builder instance with the same state
	 *
	 * @example
	 * ```typescript
	 * const builder1 = new MyBuilder({}).setName('John');
	 * const builder2 = builder1.clone();
	 * // builder2 is independent of builder1
	 * ```
	 */
	clone(): this {
		const clonedData = deepCloneState(this._actual);
		return this.instantiateBuilder(clonedData, this._requiredFields, this._validators);
	}

	/**
	 * Builds and freezes the final object with both compile-time and runtime validation.
	 * The returned object is shallowly frozen - top-level properties cannot be modified,
	 * but nested objects remain mutable.
	 *
	 * - Compile-time: TypeScript enforces all required properties are set
	 * - Runtime: Validates the configured required fields and applies Object.freeze()
	 *
	 * @returns The frozen object of type Readonly<T>
	 * @throws {Error} If any required field is missing at runtime
	 */
	buildFrozen<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): Readonly<T> {
		const builder = asBuilder<T>(this);
		builder.assertValid("buildFrozen");

		return Object.freeze(builder.snapshot());
	}

	/**
	 * Builds and deeply freezes the final object with both compile-time and runtime validation.
	 * The returned object is recursively frozen - all nested objects and arrays are also frozen.
	 *
	 * - Compile-time: TypeScript enforces all required properties are set
	 * - Runtime: Validates the configured required fields and recursively applies Object.freeze()
	 *
	 * @returns The deeply frozen object of type DeepReadonly<T>
	 * @throws {Error} If any required field is missing at runtime
	 */
	buildDeepFrozen<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): DeepReadonly<T> {
		const builder = asBuilder<T>(this);
		builder.assertValid("buildDeepFrozen");

		return deepHarden(builder.snapshot(), "freeze") as DeepReadonly<T>;
	}

	/**
	 * Builds and seals the final object with both compile-time and runtime validation.
	 * The returned object is shallowly sealed - properties cannot be added or removed,
	 * but existing properties can still be modified. Nested objects remain unsealed.
	 *
	 * - Compile-time: TypeScript enforces all required properties are set
	 * - Runtime: Validates the configured required fields and applies Object.seal()
	 *
	 * @returns The sealed object of type T
	 * @throws {Error} If any required field is missing at runtime
	 */
	buildSealed<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): T {
		const builder = asBuilder<T>(this);
		builder.assertValid("buildSealed");

		return Object.seal(builder.snapshot());
	}

	/**
	 * Builds and deeply seals the final object with both compile-time and runtime validation.
	 * The returned object is recursively sealed - properties cannot be added or removed at any level,
	 * but existing properties can still be modified.
	 *
	 * - Compile-time: TypeScript enforces all required properties are set
	 * - Runtime: Validates the configured required fields and recursively applies Object.seal()
	 *
	 * @returns The deeply sealed object of type T
	 * @throws {Error} If any required field is missing at runtime
	 */
	buildDeepSealed<Self>(this: BuildableThis<Self, InternalBuilderBrand<T>>): T {
		const builder = asBuilder<T>(this);
		builder.assertValid("buildDeepSealed");

		return deepHarden(builder.snapshot(), "seal");
	}
}

/**
 * Recovers the builder inside a validated build variant.
 *
 * Those variants type their `this` parameter as {@link BuildableThis} - the receiver when
 * buildable, otherwise the error type - which hides the class members from the method body.
 * The runtime value is always the builder itself. A module-level function rather than a
 * method: every runtime member of the builder has to be reserved for the auto builders.
 *
 * @internal
 */
function asBuilder<T extends object>(receiver: unknown): CeriosBuilder<T> {
	return receiver as CeriosBuilder<T>;
}
