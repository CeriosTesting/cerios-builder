import {
	BuildableThis,
	assertSafeKey,
	deepClone,
	deepCloneState,
	deepEquals,
	deepHarden,
	findMissingRequiredFields,
	ownEnumerableKeys,
	pickRequiredRoots,
	toRequiredPaths,
} from "./auto-builder-core";
import { CeriosBuilderError, ValidatorFailures, runValidatorsAgainst, throwIfInvalid } from "./builder-error";
import { BuilderState, StoredValidator, forkBuilder, stateOf } from "./builder-state";
import type { InternalBuilderBrand } from "./cerios-builder";
import type {
	BuilderTargetMarker,
	DataPropertiesOnly,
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
	WritableKeys,
} from "./types";

// Defined next to the other shared types; still importable from here, as before.
export type { DataPropertiesOnly } from "./types";

/**
 * Type representing a class constructor that can be instantiated with optional partial data.
 * @template T - The type that the constructor creates
 */
export type ClassConstructor<T> = new (data?: Partial<T>) => T;

/**
 * Makes the class instance from the values a class builder collected; see the `construct`
 * option of `CeriosClassAutoBuilder`. Receives a copy of the values set so far, so it may
 * change them freely, and must return an instance of the class.
 *
 * @template T - The class being built
 */
export type ClassConstructFunction<T> = (data: Partial<DataPropertiesOnly<T>>) => T;

/**
 * Getter-only accessor names per target class, computed once per class.
 * @internal
 */
const GETTER_ONLY_KEYS_CACHE = new WeakMap<object, ReadonlySet<string>>();

/**
 * Collects the names on the class's prototype chain that resolve to an accessor with a
 * getter but no setter. The nearest descriptor wins, so a derived class that redeclares an
 * inherited getter-only accessor as a getter/setter pair makes the name writable again.
 *
 * `DataPropertiesOnly` cannot exclude these at the type level - a getter is structurally
 * indistinguishable from a data property - so they must be caught at runtime instead.
 *
 * @internal
 */
function getterOnlyKeys(ctor: ClassConstructor<object>): ReadonlySet<string> {
	const cached = GETTER_ONLY_KEYS_CACHE.get(ctor);
	if (cached) {
		return cached;
	}
	const keys = new Set<string>();
	const seen = new Set<string>();
	let proto: object | null = ctor.prototype as object | null;
	while (proto && proto !== Object.prototype) {
		for (const name of Object.getOwnPropertyNames(proto)) {
			if (seen.has(name)) {
				continue;
			}
			seen.add(name);
			const descriptor = Object.getOwnPropertyDescriptor(proto, name);
			if (descriptor?.get && !descriptor.set) {
				keys.add(name);
			}
		}
		proto = Object.getPrototypeOf(proto) as object | null;
	}
	GETTER_ONLY_KEYS_CACHE.set(ctor, keys);
	return keys;
}

/**
 * Field-initializer defaults per target class, computed once per class.
 *
 * `null` records a class whose constructor cannot be called without arguments.
 * @internal
 */
const PROBE_DEFAULTS_CACHE = new WeakMap<object, Record<string, unknown> | null>();

/**
 * The validators that run on the built instance instead of on the collected values: the
 * wrappers `addInstanceValidator()` creates. They travel in the builder's one validator
 * list, and this is what tells the two kinds apart. Weak, so a builder that goes away takes
 * its validators with it.
 * @internal
 */
const INSTANCE_VALIDATORS = new WeakSet<object>();

/**
 * The property values a target class produces when constructed with no data at all.
 *
 * This is what separates a field initializer's untouched default from a value the
 * constructor genuinely derived from the builder's data - both are non-`undefined` on the
 * built instance, and nothing else distinguishes them.
 *
 * Constructed at most once per class and only on the ambiguous path, so classes that never
 * read the data or assign it straight through never pay for it. A constructor that demands
 * arguments throws here; that is recorded as `null`, and the caller then falls back to
 * assigning, which keeps the builder's "what you set is what you get" guarantee rather than
 * silently dropping a value.
 *
 * @internal
 */
function probeDefaults(ctor: ClassConstructor<object>): Record<string, unknown> | null {
	const cached = PROBE_DEFAULTS_CACHE.get(ctor);
	if (cached !== undefined) {
		return cached;
	}
	let defaults: Record<string, unknown> | null = null;
	try {
		const probe = new ctor() as Record<string, unknown>;
		defaults = {};
		for (const key of Object.keys(probe)) {
			defaults[key] = probe[key];
		}
	} catch {
		defaults = null;
	}
	PROBE_DEFAULTS_CACHE.set(ctor, defaults);
	return defaults;
}

/**
 * Decides whether a single built value still has to be assigned onto the instance.
 *
 * This used to be one all-or-nothing flag for the whole object: if any key came back
 * `undefined` the constructor was assumed to have ignored the data and every key was
 * overwritten, otherwise none was. A class with field initializers broke both halves of
 * that - the initializer left nothing `undefined`, so a class that never read `data` at all
 * (`class Envelope { resultSet = new ResultSet() }`) looked exactly like one that had
 * consumed it, and the built value was silently dropped.
 *
 * The question is per key, and it is "did the constructor derive this value from the data?"
 * A constructor with `length` 0 is taken not to use the data. For any other, the value is
 * compared with what the class produces without any data.
 *
 * `length` 0 also covers a parameter with a default (`data: Partial<T> = {}`), a rest
 * parameter, and a subclass without a constructor of its own, whose values are assigned
 * over whatever the constructor derived. Observing what the constructor reads instead was
 * tried; every way of doing it (accessors on the data, a `Proxy` of it) shows through to a
 * constructor that keeps its data, and the README documents the limitation instead.
 *
 * A module-level function rather than a method: every runtime member of the builder has to
 * be reserved, and reserving a name costs users a property they can no longer declare.
 *
 * @internal
 */
function shouldAssign<T extends object>(
	ctor: ClassConstructor<T>,
	instance: T,
	data: Partial<T>,
	key: keyof T,
): boolean {
	// The constructor stored the value verbatim; assigning would be a no-op.
	if (instance[key] === data[key]) {
		return false;
	}
	// No data parameter declared, so the constructor is taken not to have derived anything
	// from the data - whatever is on the instance is a field initializer default.
	if (ctor.length === 0) {
		return true;
	}
	const defaults = probeDefaults(ctor);
	// Constructor requires arguments, so its defaults are unknowable; prefer the value the
	// caller explicitly asked for over one we cannot account for.
	if (defaults === null) {
		return true;
	}
	// Constructing without data leaves this key unset, yet it has a value now: that value can
	// only have come from the data, so the constructor transformed it. Keep it.
	if (defaults[key as string] === undefined) {
		return instance[key] === undefined;
	}
	// A default exists and the instance still holds it: the data never reached this key.
	return deepEquals(instance[key], defaults[key as string]);
}

/**
 * Makes the instance through the builder's `construct` option. Nothing is assigned afterwards:
 * the function decides what the instance holds.
 *
 * @throws {CeriosBuilderError} with code `INVALID_OPTIONS` if the function returns something
 * that is not an instance of the class
 */
function constructThrough<T extends object>(state: ClassBuilderState<T>, construct: ClassConstructFunction<T>): T {
	// A copy, like the data handed to a constructor: the function may change what it is given.
	const instance: unknown = construct(deepCloneState(state.data));
	if (!(instance instanceof state.classConstructor)) {
		throw new CeriosBuilderError(
			`The construct option of the ${state.classConstructor.name} builder returned ${describeConstructed(instance)}, not an instance of ${state.classConstructor.name}.`,
			[],
			[],
			{ code: "INVALID_OPTIONS" },
		);
	}
	return instance;
}

/** Names what a `construct` function returned, for its error message. */
function describeConstructed(value: unknown): string {
	if (value === null || (typeof value !== "object" && typeof value !== "function")) {
		return String(value);
	}
	const prototype = Object.getPrototypeOf(value) as { constructor?: { name?: string } } | null;
	if (prototype === null || prototype === Object.prototype) {
		return "a plain object";
	}
	// An anonymous class has the name "", not undefined.
	const name = prototype.constructor?.name ?? "";
	return name === "" ? "an instance of an anonymous class" : `an instance of ${name}`;
}

/**
 * Makes the instance from the builder's state, without any check: through the `construct`
 * option when the builder has one, otherwise with `new Class(data)`.
 */
function makeInstance<T extends object>(state: ClassBuilderState<T>): T {
	return state.construct === undefined
		? constructTarget(state.classConstructor, state.data)
		: constructThrough(state, state.construct);
}

/**
 * Constructs the target class from the builder's state, without any check.
 *
 * Values the constructor derived from the data are left alone; the rest are assigned
 * afterwards, per key - see `shouldAssign`.
 */
function constructTarget<T extends object>(ctor: ClassConstructor<T>, actual: Partial<T>): T {
	// Constructed from a copy: handing the builder's state to the constructor made the built
	// instance alias the builder's own nested state, so mutating the result mutated the builder -
	// and `buildDeepFrozen()` froze the builder in place, silently dropping every later
	// write. The object builder does the same through `snapshot()`.
	const data = deepCloneState(actual);
	const instance = new ctor(data);

	// The write-path guards keep getter-only accessor keys out of the state; filtering
	// here as well keeps [[Set]] from ever reaching a get-only accessor (which throws a
	// bare TypeError) should a future write path miss the guard.
	const getterOnly = getterOnlyKeys(ctor);
	// Symbol keys included, so a symbol-keyed value in the builder state reaches the
	// instance even when the constructor does not take the data over itself.
	const dataKeys = ownEnumerableKeys(data).filter(
		(key) => typeof key !== "string" || !getterOnly.has(key),
	) as (keyof T)[];
	for (const key of dataKeys) {
		if (shouldAssign(ctor, instance, data, key)) {
			(instance as Partial<T>)[key] = data[key];
		}
	}
	return instance;
}

/**
 * Rejects writes to a getter-only accessor of the target class.
 *
 * Without this, the value sat in the builder state until build, where assigning it threw
 * `TypeError: Cannot set property ... which has only a getter` - far from the misuse and
 * without naming the builder as the culprit.
 *
 * @throws {CeriosBuilderError} If the key is a getter-only accessor on the target class
 * @internal
 */
function assertNotGetterOnly(ctor: ClassConstructor<object>, key: PropertyKey): void {
	if (typeof key === "string" && getterOnlyKeys(ctor).has(key)) {
		throw new CeriosBuilderError(
			`"${key}" is a getter-only accessor on ${ctor.name}; its value is computed by the class and cannot be set through the builder.`,
			[],
			[],
			{ code: "READ_ONLY_ACCESSOR" },
		);
	}
}

/**
 * Internal brand for class-builder type-state tracking: the object builders' brand, so the
 * helper types (`BuilderWith`, `BuilderWithout`, ...) work on a class builder too.
 * Prefer `BuilderWith` in public APIs.
 * @internal
 */
export type InternalClassBrand<T> = InternalBuilderBrand<T>;

/**
 * The writable data properties of T: what the gate may demand and what a builder can
 * actually assign. Getter-only accessors surface as `readonly` properties, so this view is
 * what keeps them out of the build gate — a gate demanding a computed property would make
 * the class unbuildable through the validated variants.
 * @internal
 */
export type WritableDataProperties<T> = Pick<DataPropertiesOnly<T>, WritableKeys<DataPropertiesOnly<T>>>;

type RootFromPath<P extends string> = P extends `${infer K}.${string}` ? K : P;

type ClassStepKey<T extends object, S extends keyof T | ClassPath<T>> = S extends keyof T
	? Extract<S, keyof DataPropertiesOnly<T>>
	: Extract<RootFromPath<S & string>, keyof DataPropertiesOnly<T>>;

/**
 * What a class-builder setter returns: the same builder, now remembering that property `S`
 * is set.
 *
 * You see this in hovers and in build errors - `ClassBuilderWithProperty<PersonBuilder, Person, "name">`
 * reads as "a PersonBuilder with `name` set". Chained setters nest. You don't need to write
 * this type yourself; to annotate your own methods, use `BuilderWith<this, "key", YourBuilder>`.
 *
 * `BuilderWithProperty<B, T, S>` gives the same type for a class builder. This is the one the
 * class setters return, because it checks `S` against the data properties only.
 *
 * Supports both direct data-property keys ("name") and nested paths ("address.city"); a path
 * counts as setting its root property.
 *
 * @template B - The builder before the property was set
 * @template T - The class being built
 * @template S - The property (or path) that was set
 */
export type ClassBuilderWithProperty<B, T extends object, S extends keyof T | ClassPath<T>> = B &
	InternalClassBrand<Pick<DataPropertiesOnly<T>, ClassStepKey<T, S>>>;

/**
 * Brands T's data properties one key at a time and intersects the results, matching the shape
 * that chaining single-key `ClassBuilderWithProperty` applications actually produces - rather
 * than one `Pick` over the whole key union. The two are structurally equivalent for concrete
 * types, but not always provably assignable to each other when compared against an unresolved
 * polymorphic `this`, which is what `ClassBuilderWith` is typically instantiated with. Used by
 * `ClassBuilderWith` only - `ClassBuilderWithProperty` keeps the plain single-`Pick` formula
 * above, since code uses it with a still-generic key parameter (`ClassBuilderWithProperty<this, T, K>`)
 * far more often than with an explicit key union, and the plain formula is the one that stays
 * comparable against a deferred `K`.
 * @internal
 */
type ClassBuilderWithBrand<T extends object, K extends keyof DataPropertiesOnly<T>> = [K] extends [never]
	? InternalClassBrand<Pick<DataPropertiesOnly<T>, never>>
	: UnionToIntersection<K extends unknown ? InternalClassBrand<Pick<DataPropertiesOnly<T>, K>> : never>;

/**
 * Extracts the class type built by any class-builder type.
 *
 * Class auto builders (`CeriosClassAutoBuilder(Class)`) declare their instance type as
 * `ClassAutoBuilderApi<T> & ClassAutoSetters<T>`, which is not assignable to the internal
 * `CeriosClassBuilder<T>` (its `protected _actual` only matches when it originates from the
 * same declaration), so they are matched structurally on `buildUnsafe`.
 *
 * @internal
 */
type ClassBuilderTargetOf<B> =
	B extends CeriosClassBuilder<infer T>
		? T
		: B extends { buildUnsafe(): infer T }
			? T extends object
				? T
				: never
			: never;

/**
 * The return type of a class-builder factory or custom method. `BuilderWith` works on class
 * builders too and gives the same type; this name is kept so code written for 1.x keeps
 * compiling, and is not deprecated.
 *
 * Expressed in terms of the builder itself: the class type is derived from the builder, so you
 * only name the builder and the data properties the method sets. Class methods are never
 * counted as properties to set.
 *
 * Use root data-property names only. A method that changes a nested value sets its *root*
 * property, so a method updating `address.city` through `this.address(...)` returns
 * `ClassBuilderWith<this, "address">`.
 *
 * In an instance method, add the builder class as a third argument -
 * `ClassBuilderWith<this, "age", PersonBuilder>`. `ClassBuilderWith<this, "age">` describes the
 * same type, but editors cannot list property names for `this`; the class is where they look
 * them up instead, so the data properties autocomplete inside the quotes.
 *
 * @template B - The class-builder type returned (a concrete builder class, or `this` inside a
 * method)
 * @template S - The data properties this method sets. Omit to mean "every data property".
 * @template KeysFrom - The builder class whose data properties `S` is checked against and
 * suggested from. Defaults to `B`; pass the class when `B` is `this`, which `B` must extend.
 *
 * @example
 * ```typescript
 * class PersonBuilder extends CeriosClassAutoBuilder(Person) {
 *   static create(): PersonBuilder { return new PersonBuilder(); }
 *   static createWithDefaults(): ClassBuilderWith<PersonBuilder, "age"> {
 *     return PersonBuilder.create().age(30);
 *   }
 *
 *   asAdult(): ClassBuilderWith<this, "age", PersonBuilder> {
 *     return this.age(18);
 *   }
 * }
 * ```
 */
export type ClassBuilderWith<
	B extends KeysFrom,
	// Constrained on `keyof TargetOfMarker<...>` rather than `keyof DataPropertiesOnly<...>`:
	// the latter is a key-remapping mapped type, which stays deferred against the
	// polymorphic `this` type and would reject valid keys in `ClassBuilderWith<this, K>`.
	// `ClassStepKey` below still narrows the brand payload to data properties only.
	S extends keyof TargetOfMarker<KeysFrom> = keyof DataPropertiesOnly<TargetOfMarker<B>>,
	KeysFrom extends BuilderTargetMarker<object> = B,
> = B & ClassBuilderWithBrand<TargetOfMarker<KeysFrom>, ClassStepKey<TargetOfMarker<KeysFrom>, S>>;

/**
 * The return type of a custom class-builder method that removes data properties - the
 * counterpart of {@link ClassBuilderWith}. `BuilderWithout` works on class builders too and
 * gives the same type; this name is kept for code written for 1.x, and is not deprecated.
 *
 * Use it to annotate a method that wraps `removeRequiredProperty` and/or
 * `removeOptionalProperty`, typically a negative-test helper.
 *
 * List every data property the method removes, required or optional:
 * - A removed **required** property keeps the compile-time-checked build variants (`build()`,
 *   `buildFrozen()`, ...) unavailable on the result, exactly as `removeRequiredProperty` does;
 *   their error lists the removed property. Use `buildUnsafe()` or `buildPartial()` instead.
 * - A removed **optional** property changes nothing at the type level, exactly as
 *   `removeOptionalProperty` does; listing it only documents what the method does.
 *
 * As with `ClassBuilderWith`, start with `this` in an instance method and end with the builder
 * class, so the data properties autocomplete inside the quotes.
 *
 * @template B - The class-builder type returned (a concrete builder class, or `this` inside a
 * method)
 * @template S - The data properties this method removes
 * @template KeysFrom - The builder class whose data properties `S` is checked against and
 * suggested from. Defaults to `B`; pass the class when `B` is `this`, which `B` must extend.
 *
 * @example
 * ```typescript
 * class PersonBuilder extends CeriosClassAutoBuilder(Person) {
 *   withoutName(): ClassBuilderWithout<this, "name", PersonBuilder> {
 *     return this.removeRequiredProperty("name");
 *   }
 * }
 * ```
 */
export type ClassBuilderWithout<
	B extends KeysFrom,
	// Constrained on `keyof TargetOfMarker<...>` for the same reason as `ClassBuilderWith`.
	S extends keyof TargetOfMarker<KeysFrom>,
	KeysFrom extends BuilderTargetMarker<object> = B,
> = WithRemovedRequiredProperties<B, Extract<S, RequiredKeys<DataPropertiesOnly<TargetOfMarker<KeysFrom>>>>>;

type ClassBuilderBaseFromFactoryReturn<R> = R extends (infer B) & InternalClassBrand<unknown> ? B : R;

type ClassBuilderTargetFromFactoryReturn<R> = ClassBuilderTargetOf<ClassBuilderBaseFromFactoryReturn<R>>;

/**
 * Helper type for composition callbacks based on a class-builder factory method.
 * `BuilderComposerFromFactory` works on class builders too; this name is kept for code written
 * for 1.x, and is not deprecated.
 *
 * This infers both the callback input type (including presets/defaults) and the
 * fully-buildable output type directly from the factory return type.
 *
 * @template F - A class-builder factory function type (for example: `typeof MyBuilder.createWithDefaults`)
 */
export type ClassBuilderComposerFromFactory<F extends (...args: never[]) => unknown> = (
	builder: ReturnType<F>,
) => ClassBuilderWithProperty<
	ClassBuilderBaseFromFactoryReturn<ReturnType<F>>,
	ClassBuilderTargetFromFactoryReturn<ReturnType<F>>,
	keyof DataPropertiesOnly<ClassBuilderTargetFromFactoryReturn<ReturnType<F>>>
>;

/**
 * Helper type to represent a path through an object structure for class properties.
 * Only considers data properties (excludes methods).
 * Handles optional properties by unwrapping them with NonNullable.
 *
 * A path stops at a mutable array (a read-only array or tuple is walked into, so
 * `"lines.0.sku"` works), at a built-in value ({@link PathLeaf}), at a type that is already
 * on the path (a self-reference such as `parent?: TreeNode`), and at {@link MaxPathDepth}
 * levels. Without the last two, a self-referencing class recursed without end and the builder
 * class failed to compile with TS2589.
 *
 * @template T - The class type at the current level
 * @template Seen - The types on the path so far, T last
 * @internal
 */
type PathImpl<
	T,
	Seen extends unknown[] = [T],
	K extends keyof DataPropertiesOnly<T> = keyof DataPropertiesOnly<T>,
> = K extends string | number
	? NonNullable<DataPropertiesOnly<T>[K]> extends object
		? NonNullable<DataPropertiesOnly<T>[K]> extends Array<unknown> | PathLeaf
			? K
			: Seen["length"] extends MaxPathDepth
				? K
				: IsTypeInList<NonNullable<DataPropertiesOnly<T>[K]>, Seen> extends true
					? K
					:
							| K
							| `${K}.${PathImpl<
									NonNullable<DataPropertiesOnly<T>[K]>,
									[...Seen, NonNullable<DataPropertiesOnly<T>[K]>]
							  > &
									string}`
		: K
	: never;

/**
 * Type representing valid dot-notation paths through class data properties.
 *
 * A path does not continue into an array, into a built-in value such as `Date`, `Map` or `Set`,
 * or back into a class it already passed through: for `class TreeNode { parent?: TreeNode }`
 * the paths are `"parent"` and the other root keys, not `"parent.parent"`.
 *
 * @template T - The class type
 */
export type ClassPath<T> = PathImpl<T>;

/**
 * Merged declaration giving every `CeriosClassBuilder` the phantom target marker, so
 * `ClassBuilderWith<this, K>` can resolve what the builder builds. Adds no runtime members.
 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging -- phantom type-only marker, no runtime members
export interface CeriosClassBuilder<T extends object> extends BuilderTargetMarker<T> {}

/**
 * What a class builder holds: the object builder's state plus the class it builds.
 * @internal
 */
export interface ClassBuilderState<T extends object> extends BuilderState<T> {
	/**
	 * The class to instantiate when building. With `construct` it may have any constructor
	 * shape, abstract included; it is then only used for `instanceof` and the getter-only guard.
	 */
	readonly classConstructor: ClassConstructor<T>;
	/** Makes the instance instead of `new classConstructor(data)`, when the builder was given one. */
	readonly construct: ClassConstructFunction<T> | undefined;
}

/**
 * The runtime base of {@link CeriosClassAutoBuilder}: the validation, copy-on-write and build
 * logic of a class builder. Not exported from the package; the generated setters and the
 * public API types live in `cerios-class-auto-builder.ts`.
 *
 * Holds no state of its own and has no internal members: the state is kept by
 * `builder-state.ts` and the helpers are module functions, so every name on a builder is either
 * a public method or free for a generated setter.
 *
 * @internal
 */
export abstract class CeriosClassBuilder<T extends object> {
	/**
	 * Sets one data property; every generated setter calls this.
	 *
	 * @param key - The data property to set
	 * @param value - Its value, copied on the way in
	 * @returns A new builder with the property set
	 * @throws {CeriosBuilderError} If the key is `__proto__` or a getter-only accessor
	 */
	setProperty<K extends keyof DataPropertiesOnly<T>>(
		key: K,
		value: DataPropertiesOnly<T>[K],
	): ClassBuilderWithProperty<this, T, K> {
		assertSafeKey(key);
		const state = classState<T>(this);
		assertNotGetterOnly(state.classConstructor, key);
		const data = {
			...state.data,
			// Copied on the way in: the caller keeps the original, and changing it later must
			// not change what this builder builds.
			[key]: deepClone(value),
		};
		return forkBuilder<this, ClassBuilderState<T>>(this, { data }) as ClassBuilderWithProperty<this, T, K>;
	}

	/**
	 * Sets the runtime-validated required field paths. Copy-on-write, like every method here.
	 *
	 * @param fields - Dot-notation paths, or an exhaustive {@link RequiredFieldsRecord}
	 * @returns A new builder with these required fields
	 */
	setRequiredFields(fields: ReadonlyArray<ClassPath<T>> | RequiredFieldsRecord<DataPropertiesOnly<T>>): this {
		return forkBuilder<this, ClassBuilderState<T>>(this, { requiredFields: new Set<string>(toRequiredPaths(fields)) });
	}

	/**
	 * Adds a custom validator that runs during build, before the class is instantiated. It
	 * receives the collected values and returns `true` when valid, `false` or an error message
	 * when not; a validator that throws counts as failed.
	 *
	 * @param validator - Function that validates the collected values
	 * @returns A new builder with the validator added
	 */
	addValidator(validator: StoredValidator<T>): this {
		return forkBuilder<this, ClassBuilderState<T>>(this, {
			validators: [...classState<T>(this).validators, validator],
		});
	}

	/**
	 * Adds a validator that checks the built instance.
	 *
	 * A validator added with `addValidator()` runs before the class is instantiated and
	 * receives the values collected so far, so it cannot call a method, read a getter, or see
	 * anything the constructor derives. This one runs afterwards, on the instance the build
	 * method is about to return, in the build variants that validate at runtime, after the
	 * required-field check and the `addValidator()` validators have passed.
	 *
	 * @param validator - Function that validates the built instance
	 * @returns A new builder with the validator added
	 * @throws {CeriosBuilderError} From the build method, if the validator does not return `true`
	 */
	addInstanceValidator(validator: (instance: T) => boolean | string): this {
		// Kept in the same list as the `addValidator()` validators, behind a wrapper that is
		// marked as running on the instance. The wrapper is new on every call, so the caller's
		// own function is never marked and can still be passed to `addValidator()` as well.
		const onInstance = (instance: Partial<T>): boolean | string => validator(instance as T);
		// The failure message names the validator ("Validator #0 (isAdult) returned false").
		Object.defineProperty(onInstance, "name", { value: validator.name, configurable: true });
		INSTANCE_VALIDATORS.add(onInstance);
		return forkBuilder<this, ClassBuilderState<T>>(this, {
			validators: [...classState<T>(this).validators, onInstance],
		});
	}

	/**
	 * Removes an optional data property from the builder.
	 *
	 * @param key - The optional property to remove
	 * @returns A new builder without the property
	 */
	removeOptionalProperty<K extends OptionalKeys<DataPropertiesOnly<T>>>(key: K): this {
		const data = { ...classState<T>(this).data };
		delete data[key as keyof T];
		return forkBuilder<this, ClassBuilderState<T>>(this, { data });
	}

	/**
	 * Removes a required data property from the builder - typically to produce an invalid
	 * instance for a negative test. For an optional property, use `removeOptionalProperty`.
	 *
	 * The returned builder can no longer use the compile-time-validated build variants
	 * (`build()`, `buildFrozen()`, ...); use `buildUnsafe()` or `buildPartial()` instead.
	 *
	 * @param key - The required property to remove
	 * @returns A new builder without the property
	 */
	removeRequiredProperty<K extends RequiredKeys<DataPropertiesOnly<T>>>(key: K): this & RemovedRequiredProperties<K> {
		const data = { ...classState<T>(this).data };
		delete data[key as keyof T];
		return forkBuilder<this, ClassBuilderState<T>>(this, { data });
	}

	/**
	 * Removes every data property that is not one of the builder's runtime required fields. A
	 * nested required path keeps its whole root property.
	 *
	 * @returns A new builder holding only the configured required fields
	 * @throws {CeriosBuilderError} with code `REQUIRED_FIELDS_NOT_CONFIGURED` when the builder has
	 * no configured required fields
	 */
	clearOptionalProperties(): this {
		const state = classState<T>(this);
		// Keep only properties in the required list; a nested path keeps its root object.
		return forkBuilder<this, ClassBuilderState<T>>(this, { data: pickRequiredRoots(state.data, state.requiredFields) });
	}

	/**
	 * Builds the class instance with compile-time and runtime validation.
	 *
	 * @returns The fully built and validated class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	build<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): T {
		return instantiate<T>(this, "build");
	}

	/**
	 * Builds the class instance with only compile-time validation, skipping runtime checks.
	 *
	 * @returns The fully built class instance
	 */
	buildWithoutRuntimeValidation<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): T {
		return instantiate<T>(this);
	}

	/**
	 * Builds the class instance with only runtime validation, skipping compile-time checks.
	 *
	 * @returns The fully built class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildWithoutCompileTimeValidation(): T {
		return instantiate<T>(this, "buildWithoutCompileTimeValidation");
	}

	/**
	 * Builds the class instance without any validation.
	 *
	 * @returns The built class instance (may be incomplete)
	 */
	buildUnsafe(): T {
		return instantiate<T>(this);
	}

	/**
	 * Builds a partial object (may not have all required fields).
	 *
	 * @returns A copy of the values set so far
	 */
	buildPartial(): Partial<T> {
		// Deep-copied, not returned live: a shallow spread still let a caller reach into a
		// nested object and mutate the builder through it.
		return deepCloneState(classState<T>(this).data);
	}

	/**
	 * Builds and shallowly freezes the class instance.
	 *
	 * @returns The frozen class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildFrozen<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): Readonly<T> {
		return Object.freeze(instantiate<T>(this, "buildFrozen"));
	}

	/**
	 * Builds and deeply freezes the class instance.
	 *
	 * @returns The deeply frozen class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildDeepFrozen<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): DeepReadonly<T> {
		return deepHarden(instantiate<T>(this, "buildDeepFrozen"), "freeze") as DeepReadonly<T>;
	}

	/**
	 * Builds and shallowly seals the class instance.
	 *
	 * @returns The sealed class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildSealed<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): T {
		return Object.seal(instantiate<T>(this, "buildSealed"));
	}

	/**
	 * Builds and deeply seals the class instance.
	 *
	 * @returns The deeply sealed class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildDeepSealed<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): T {
		return deepHarden(instantiate<T>(this, "buildDeepSealed"), "seal");
	}

	/**
	 * Creates an independent copy of the builder.
	 *
	 * @returns A new builder with the same state
	 */
	clone(): this {
		return forkBuilder<this, ClassBuilderState<T>>(this, { data: deepCloneState(classState<T>(this).data) });
	}
}

/**
 * The state of a class builder. Takes `unknown` because the validated build variants type
 * their `this` as {@link BuildableThis}, which hides the class members.
 * @internal
 */
function classState<T extends object>(builder: unknown): ClassBuilderState<T> {
	return stateOf<ClassBuilderState<T>>(builder);
}

/**
 * Validates the seed data a class builder is constructed with and returns its initial state.
 * Seed data bypasses `setProperty`, so it needs the same getter-only guard here.
 * @internal
 */
export function initialClassState<T extends object>(
	classConstructor: ClassConstructor<T>,
	data: Partial<T>,
	requiredFields: ReadonlySet<string> | undefined,
	validators: ReadonlyArray<StoredValidator<T>>,
	construct: ClassConstructFunction<T> | undefined,
): ClassBuilderState<T> {
	for (const key of Object.keys(data)) {
		assertNotGetterOnly(classConstructor, key);
	}
	return { classConstructor, construct, data, requiredFields, validators };
}

/**
 * Runs all custom validators except the instance validators, and returns any error messages.
 * @internal
 */
function runValidators<T extends object>(state: ClassBuilderState<T>): ValidatorFailures {
	// The instance validators wait for the instance; see `instantiate`.
	const onInstance = (validator: StoredValidator<T>): boolean => INSTANCE_VALIDATORS.has(validator);
	if (state.validators.every(onInstance)) {
		return runValidatorsAgainst(state.validators, state.data, onInstance);
	}
	// A copy, not the live state: a validator that changes what it is given (sorting an
	// array in place is enough) must not change the builder.
	return runValidatorsAgainst(state.validators, deepCloneState(state.data), onInstance);
}

/**
 * Instantiates the target class from the builder's state. Only the build variants that
 * validate pass their name, and get every runtime check, in this order: the required fields,
 * the validators, then the instance validators on the finished instance (before a frozen or
 * sealed variant hardens it).
 *
 * A required field the builder did not set may still be supplied by the class, through a field
 * initializer or its constructor. Such a field is looked up on the instance before it is
 * reported as missing, so in that case only the class is constructed before the checks. If the
 * constructor throws then, the missing fields are reported with its error as the cause: a
 * constructor that cannot cope with absent data is the likely reason.
 *
 * @param builder - The builder being built
 * @param validatedBy - The validating build variant being run, used in error messages
 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
 * @internal
 */
function instantiate<T extends object>(builder: unknown, validatedBy?: string): T {
	const state = classState<T>(builder);
	if (validatedBy === undefined) {
		return makeInstance(state);
	}

	const assertValid = (missing: ReadonlyArray<string>, missingCause?: { readonly error: unknown }): void =>
		throwIfInvalid(validatedBy, missing, () => runValidators(state), missingCause);

	const notSetOnBuilder = findMissingRequiredFields(state.data, [...(state.requiredFields ?? [])]);
	let instance: T;
	if (notSetOnBuilder.length === 0) {
		assertValid([]);
		instance = makeInstance(state);
	} else {
		try {
			instance = makeInstance(state);
		} catch (error) {
			assertValid(notSetOnBuilder, { error });
			throw error;
		}
		assertValid(findMissingRequiredFields(instance, notSetOnBuilder));
	}

	if (state.validators.some((validator) => INSTANCE_VALIDATORS.has(validator))) {
		throwIfInvalid(validatedBy, [], () =>
			runValidatorsAgainst(state.validators, instance, (validator) => !INSTANCE_VALIDATORS.has(validator)),
		);
	}
	return instance;
}
