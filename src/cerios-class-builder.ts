import {
	BuildableThis,
	assertSafeKey,
	assertValidator,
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
import type { BuilderWithProperty, InternalBuilderBrand } from "./cerios-builder";
import type {
	BuilderTargetMarker,
	DataPropertiesOnly,
	DeepReadonly,
	IsTypeInList,
	MaxPathDepth,
	OptionalKeys,
	PathLeaf,
	PathStep,
	RemovedRequiredProperties,
	RequiredFieldsRecord,
	RequiredKeys,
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
 * Getter-only accessor keys per target class, computed once per class.
 * @internal
 */
const GETTER_ONLY_KEYS_CACHE = new WeakMap<object, ReadonlySet<PropertyKey>>();

/**
 * Collects the keys on the class's prototype chain, string and symbol alike, that resolve to an
 * accessor with a getter but no setter. The nearest descriptor wins, so a derived class that redeclares an
 * inherited getter-only accessor as a getter/setter pair makes the name writable again.
 *
 * `DataPropertiesOnly` cannot exclude these at the type level - a getter is structurally
 * indistinguishable from a data property - so they must be caught at runtime instead.
 *
 * @internal
 */
function getterOnlyKeys(ctor: ClassConstructor<object>): ReadonlySet<PropertyKey> {
	const cached = GETTER_ONLY_KEYS_CACHE.get(ctor);
	if (cached) {
		return cached;
	}
	const keys = new Set<PropertyKey>();
	const seen = new Set<PropertyKey>();
	let proto: object | null = ctor.prototype as object | null;
	while (proto && proto !== Object.prototype) {
		// Symbol keys too: a symbol-keyed getter failed at build with a bare TypeError.
		for (const name of Reflect.ownKeys(proto)) {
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
	const dataKeys = ownEnumerableKeys(data).filter((key) => !getterOnly.has(key)) as (keyof T)[];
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
	if (getterOnlyKeys(ctor).has(key)) {
		const name = typeof key === "symbol" ? key.toString() : `"${String(key)}"`;
		throw new CeriosBuilderError(
			`${name} is a getter-only accessor on ${ctor.name}; its value is computed by the class and cannot be set through the builder.`,
			[],
			[],
			{ code: "READ_ONLY_ACCESSOR" },
		);
	}
}

/**
 * The data properties of class T that a setter can set: no methods, getters or `readonly`
 * fields. A class builder's `build()` checks these, and they are the keys its `BuilderWith`,
 * `BuilderWithout`, `removeRequiredProperty()` and `removeOptionalProperty()` accept.
 *
 * Getter-only accessors surface as `readonly` properties, so this view is what keeps them out
 * of the build gate: a gate demanding a computed property would make the class unbuildable
 * through the validated variants.
 *
 * @template T - The class type
 */
export type WritableDataProperties<T> = Pick<DataPropertiesOnly<T>, WritableKeys<DataPropertiesOnly<T>>>;

/**
 * Helper type to represent a path through an object structure for class properties.
 * Only considers data properties (excludes methods).
 * Handles optional properties by unwrapping them with NonNullable.
 *
 * A path stops at a mutable array (a read-only array or tuple is walked into by its elements,
 * see {@link PathStep}, so `"lines.0"` and `"lines.0.sku"` work), at a built-in value ({@link PathLeaf}), at a type that is already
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
									PathStep<NonNullable<DataPropertiesOnly<T>[K]>>,
									[...Seen, NonNullable<DataPropertiesOnly<T>[K]>]
							  > &
									(string | number)}`
		: K
	: never;

/**
 * Type representing valid dot-notation paths through class data properties.
 *
 * A path continues into a read-only array or tuple by its elements (`"lines.0"`, `"lines.0.sku"`),
 * not its methods. It does not continue into a mutable array, into a built-in value such as `Date`, `Map` or `Set`,
 * or back into a class it already passed through: for `class TreeNode { parent?: TreeNode }`
 * the paths are `"parent"` and the other root keys, not `"parent.parent"`.
 *
 * @template T - The class type
 */
export type ClassPath<T> = PathImpl<T>;

/**
 * Merged declaration giving every `CeriosClassBuilder` the phantom target marker, so
 * `BuilderWith<this, K>` can resolve what the builder builds. Adds no runtime members.
 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging -- phantom type-only marker, no runtime members
export interface CeriosClassBuilder<T extends object> extends BuilderTargetMarker<T, WritableDataProperties<T>> {}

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
	 * @throws {CeriosBuilderError} If the key is `__proto__`, or a getter-only accessor on a
	 * builder without `construct`
	 */
	setProperty<K extends keyof DataPropertiesOnly<T>>(
		key: K,
		value: DataPropertiesOnly<T>[K],
	): BuilderWithProperty<this, T, K & keyof T> {
		assertSafeKey(key);
		const state = classState<T>(this);
		// With `construct` nothing is assigned to the instance, so a value for a getter is just a
		// value handed to `construct`.
		if (state.construct === undefined) {
			assertNotGetterOnly(state.classConstructor, key);
		}
		const data = {
			...state.data,
			// Copied on the way in: the caller keeps the original, and changing it later must
			// not change what this builder builds.
			[key]: deepClone(value),
		};
		return forkBuilder<this, ClassBuilderState<T>>(this, { data }) as BuilderWithProperty<this, T, K & keyof T>;
	}

	/**
	 * Sets the runtime-validated required field paths. Copy-on-write, like every method here.
	 *
	 * @param fields - Dot-notation paths, or an exhaustive {@link RequiredFieldsRecord}
	 * @returns A new builder with these required fields
	 */
	setRequiredFields(
		fields: ReadonlyArray<ClassPath<T>> | RequiredFieldsRecord<DataPropertiesOnly<T>, WritableDataProperties<T>>,
	): this {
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
		assertValidator(validator, "addValidator");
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
		assertValidator(validator, "addInstanceValidator");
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
	removeOptionalProperty<K extends OptionalKeys<WritableDataProperties<T>>>(key: K): this {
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
	removeRequiredProperty<K extends RequiredKeys<WritableDataProperties<T>>>(
		key: K,
	): this & RemovedRequiredProperties<K> {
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
	build<Self>(this: BuildableThis<Self, InternalBuilderBrand<WritableDataProperties<T>>>): T {
		return instantiate<T>(this, "build");
	}

	/**
	 * Builds the class instance with only compile-time validation, skipping runtime checks.
	 *
	 * @returns The fully built class instance
	 */
	buildWithoutRuntimeValidation<Self>(this: BuildableThis<Self, InternalBuilderBrand<WritableDataProperties<T>>>): T {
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
	buildFrozen<Self>(this: BuildableThis<Self, InternalBuilderBrand<WritableDataProperties<T>>>): Readonly<T> {
		return Object.freeze(instantiate<T>(this, "buildFrozen"));
	}

	/**
	 * Builds and deeply freezes the class instance.
	 *
	 * @returns The deeply frozen class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildDeepFrozen<Self>(this: BuildableThis<Self, InternalBuilderBrand<WritableDataProperties<T>>>): DeepReadonly<T> {
		return deepHarden(instantiate<T>(this, "buildDeepFrozen"), "freeze") as DeepReadonly<T>;
	}

	/**
	 * Builds and shallowly seals the class instance.
	 *
	 * @returns The sealed class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildSealed<Self>(this: BuildableThis<Self, InternalBuilderBrand<WritableDataProperties<T>>>): T {
		return Object.seal(instantiate<T>(this, "buildSealed"));
	}

	/**
	 * Builds and deeply seals the class instance.
	 *
	 * @returns The deeply sealed class instance
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildDeepSealed<Self>(this: BuildableThis<Self, InternalBuilderBrand<WritableDataProperties<T>>>): T {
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
 * Seed data bypasses `setProperty`, so it needs the same guards here:
 * - An own `__proto__` key, as `JSON.parse` makes from untrusted input, is rejected. The data is
 *   handed to the class's constructor, where `Object.assign(this, data)` would re-parent the
 *   instance: no longer an instance of the class, with the attacker's properties inherited.
 * - A getter-only accessor is rejected. A builder with `construct` skips this one, as
 *   `setProperty` does: nothing is assigned to its instance.
 *
 * @throws {CeriosBuilderError} with code `UNSAFE_PROPERTY_KEY` or `READ_ONLY_ACCESSOR`
 * @internal
 */
export function initialClassState<T extends object>(
	classConstructor: ClassConstructor<T>,
	data: Partial<T>,
	requiredFields: ReadonlySet<string> | undefined,
	validators: ReadonlyArray<StoredValidator<T>>,
	construct: ClassConstructFunction<T> | undefined,
): ClassBuilderState<T> {
	if (Object.prototype.hasOwnProperty.call(data, "__proto__")) {
		assertSafeKey("__proto__");
	}
	if (construct === undefined) {
		for (const key of ownEnumerableKeys(data)) {
			assertNotGetterOnly(classConstructor, key);
		}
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
