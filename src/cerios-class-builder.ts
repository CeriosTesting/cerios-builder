// oxlint-disable typescript/no-deprecated
import {
	BuildableThis,
	assertSafeKey,
	assertSafePath,
	cloneStateForConstructor,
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
import type {
	BuilderTargetMarker,
	DeepReadonly,
	IsTypeInList,
	MaxPathDepth,
	NoRemovedRequiredProperties,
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

/**
 * Type representing a class constructor that can be instantiated with optional partial data.
 * @template T - The type that the constructor creates
 */
export type ClassConstructor<T> = new (data?: Partial<T>) => T;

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
 * Classes whose constructor rejected the read-observing proxy - see `constructRecordingReads`.
 * Weak, so a class that goes away is not kept alive by it.
 * @internal
 */
const PLAIN_CONSTRUCTION = new WeakSet<object>();

/**
 * The read keys of a construction in which no key counts as read: every value the
 * constructor did not store as it was is assigned afterwards.
 * @internal
 */
const NOTHING_READ: ReadonlySet<PropertyKey> = new Set<PropertyKey>();

/**
 * Constructs the target class from a private copy of the builder's state, and reports which
 * keys of that copy count as read by the constructor - which decides, in `shouldAssign`,
 * whether a value the instance does not hold verbatim is assigned afterwards.
 *
 * - **A constructor that declares its data parameter** (`constructor(data?: Partial<T>)`,
 *   `length` 1 or more) gets the plain copy, and every key counts as read: the default-probe
 *   rules in `shouldAssign` decide. Nothing is observed, so the constructor can do anything
 *   with the copy - keep it in a `#private` field, freeze it, compare it by identity.
 * - **A constructor with `length` 0** - no constructor at all, a parameter with a default
 *   (`data: Partial<T> = {}`), a rest parameter - may or may not use its data. It gets a
 *   `Proxy` of the copy that notes each own property read while the constructor runs; after
 *   that the proxy only forwards. A value taken through its property descriptor
 *   (`Object.getOwnPropertyDescriptors(data)`) is not noted: `Object.freeze`,
 *   `Object.isFrozen` and `Object.keys` read every descriptor too, and would make every key
 *   count as read. A value the
 *   constructor never read is assigned afterwards; one it read goes through the
 *   default-probe rules, so a value it derived is kept. (The earlier rule assigned every
 *   value for `length` 0, overwriting what such a constructor derived.)
 *
 * The proxy has no other trap, so the copy stays an ordinary object that the
 * constructor can freeze, seal, write to or layer objects over. A constructor that keeps its
 * data as one of its own writable properties (`this.props = data`) gets the copy itself
 * there. Kept anywhere else - a `#private` field, a frozen instance, an array, a registry -
 * it stays the proxy, which reads and writes as the copy does but is a different object, and
 * which the structured-clone algorithm rejects.
 *
 * Only an ordinary copy is observed (see `cloneStateForConstructor`): state a class's own
 * `builderClone` method copied may have `#private` fields or internal slots, which a proxy
 * does not have. Such state, and a class remembered in {@link PLAIN_CONSTRUCTION}, get the
 * plain copy, with nothing counted as read - the earlier rule for `length` 0.
 *
 * The class is constructed once, apart from one case. A constructor that copies its data with
 * `structuredClone` (or `postMessage`, or Node's `v8.serialize`) fails on the proxy. It is
 * then constructed again from a fresh copy, without a proxy, and remembered, so later builds
 * construct it once without one. If that second attempt fails too, the proxy was not the
 * cause: the second error is thrown and the class is not remembered.
 *
 * A module-level function rather than a method, for the same reason as `shouldAssign`.
 *
 * @param source - The builder's state. It is copied, and never handed to the constructor.
 * @returns The instance, the copy it was constructed from, and the keys that count as read,
 * `null` meaning all of them
 * @internal
 */
function constructRecordingReads<T extends object>(
	ctor: ClassConstructor<T>,
	source: Partial<T>,
): { instance: T; data: Partial<T>; readKeys: ReadonlySet<PropertyKey> | null } {
	const { data, isOrdinaryObject } = cloneStateForConstructor(source);
	if (ctor.length > 0) {
		return { instance: new ctor(data), data, readKeys: null };
	}
	if (!isOrdinaryObject || PLAIN_CONSTRUCTION.has(ctor)) {
		return { instance: new ctor(data), data, readKeys: NOTHING_READ };
	}

	const readKeys = new Set<PropertyKey>();
	let recording = true;
	const observed = new Proxy(data, {
		get(target, key, receiver): unknown {
			if (recording && Object.prototype.hasOwnProperty.call(target, key)) {
				readKeys.add(key);
			}
			// The receiver stays the proxy, so the reads a prototype getter makes are noted too.
			return Reflect.get(target, key, receiver);
		},
	});

	let instance: T;
	try {
		instance = new ctor(observed);
	} catch (error) {
		recording = false;
		if (!isStructuredCloneFailure(error)) {
			throw error;
		}
		const fresh = deepCloneState(source);
		const plainInstance = new ctor(fresh);
		PLAIN_CONSTRUCTION.add(ctor);
		return { instance: plainInstance, data: fresh, readKeys: NOTHING_READ };
	}
	recording = false;

	// A constructor may also return its argument.
	if ((instance as object) === observed) {
		instance = data as T;
	}
	replaceOwnReferences(instance, observed, data);
	replaceOwnReferences(data, observed, data);
	return { instance, data, readKeys };
}

/**
 * Whether the error is the structured-clone algorithm refusing a value: the `DataCloneError`
 * `structuredClone` and `postMessage` throw, or the plain `Error` Node's `v8.serialize`
 * throws, whose message has a fixed shape (`#<Object> could not be cloned.`). Only that
 * shape: an error of the class's own that merely mentions cloning is not retried.
 * @internal
 */
function isStructuredCloneFailure(error: unknown): boolean {
	if (typeof error !== "object" || error === null) {
		return false;
	}
	const { name, message } = error as { name?: unknown; message?: unknown };
	if (name === "DataCloneError") {
		return true;
	}
	return (
		Object.getPrototypeOf(error) === Error.prototype &&
		typeof message === "string" &&
		/^#<[^>]*> could not be cloned\.$/.test(message)
	);
}

/**
 * Points every own writable property of `holder` that holds `proxy` at `target` instead,
 * keeping the property's attributes. A read-only property keeps the proxy, and so does a
 * holder that refuses the change (a proxy returned by the constructor, whose trap throws).
 * @internal
 */
function replaceOwnReferences(holder: object, proxy: object, target: object): void {
	for (const key of Reflect.ownKeys(holder)) {
		const descriptor = Object.getOwnPropertyDescriptor(holder, key);
		if (descriptor !== undefined && descriptor.writable === true && descriptor.value === proxy) {
			try {
				Object.defineProperty(holder, key, { ...descriptor, value: target });
			} catch {
				// The holder refused; it keeps the proxy, which behaves as the copy does.
			}
		}
	}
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
 * A constructor that never read the key cannot have; for one that did, the value is compared
 * with what the class produces without any data.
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
	readByConstructor: boolean,
): boolean {
	// The constructor stored the value verbatim; assigning would be a no-op.
	if (instance[key] === data[key]) {
		return false;
	}
	// The constructor never read this key, so it cannot have derived anything from it -
	// whatever is on the instance is a field initializer default, or nothing.
	if (!readByConstructor) {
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
		);
	}
}

/**
 * Helper to extract only data properties (exclude methods) from a class type.
 * This allows compile-time validation to work properly with classes.
 * @internal
 */
export type DataPropertiesOnly<T> = {
	[K in keyof T as T[K] extends (...args: never[]) => unknown ? never : K]: T[K];
};

/**
 * Internal brand for class-builder type-state tracking.
 * Prefer `ClassBuilderWith` in public APIs.
 * @internal
 */
export type InternalClassBrand<T> = {
	readonly __classBuilderBrand: T;
};

/**
 * Brand type specifically for class builders that only tracks data properties.
 *
 * @deprecated Prefer `ClassBuilderWith` or `ClassBuilderComposerFromFactory` in user-facing APIs.
 * This type remains exported for backward compatibility.
 */
export type CeriosClassBrand<T> = InternalClassBrand<T>;

/**
 * The writable data properties of T: what the gate may demand and what a builder can
 * actually assign. Getter-only accessors surface as `readonly` properties, so this view is
 * what keeps them out of the build gate — a gate demanding a computed property would make
 * the class unbuildable through the validated variants.
 * @internal
 */
export type WritableDataProperties<T> = Pick<DataPropertiesOnly<T>, WritableKeys<DataPropertiesOnly<T>>>;

/**
 * The condition a class builder must meet to use the compile-time-validated build variants.
 * The build variants check the same condition through their `this` parameter, which on
 * failure resolves to `MissingRequiredProperties<...>` so the compile error names the missing
 * properties; this alias remains for code that states the condition in its own types.
 *
 * Normally the accumulated {@link InternalClassBrand} must cover every required *writable*
 * data property of T. Readonly-typed properties are excluded: a getter-only accessor is
 * indistinguishable from a `readonly` field at the type level, and demanding a computed
 * property would make the class unbuildable (setting it throws at runtime). When T has no
 * required writable data properties there is nothing to track, so the gate dissolves to
 * `unknown` and `build()` is callable on a fresh builder — an all-optional class no longer
 * needs a throwaway setter call before it can build. A builder that had a required property
 * removed via `removeRequiredProperty` never passes the gate.
 *
 * @deprecated Prefer `ClassBuilderWith<YourBuilder>` to type a fully buildable builder; a
 * too-early `build()` names what is missing through `MissingRequiredProperties`.
 * This type remains exported for backward compatibility.
 *
 * @template T - The class type being built
 */
export type ClassBuildGate<T> = [RequiredKeys<WritableDataProperties<T>>] extends [never]
	? unknown
	: InternalClassBrand<WritableDataProperties<T>> & NoRemovedRequiredProperties;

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
 * this type yourself; to annotate your own methods, use `ClassBuilderWith<this, "key", YourBuilder>`.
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
 * Former name of {@link ClassBuilderWithProperty}, kept so declaration files that already
 * reference it keep compiling.
 *
 * @deprecated Use `ClassBuilderWithProperty` (or `ClassBuilderWith` to annotate your own methods).
 * @internal
 */
export type InternalClassBuilderStep<B, T extends object, S extends keyof T | ClassPath<T>> = ClassBuilderWithProperty<
	B,
	T,
	S
>;

/**
 * Helper type for fluent class-builder methods.
 * Supports both direct data-property keys ("name") and nested paths ("address.city").
 *
 * @deprecated Prefer `ClassBuilderWith<this, "key", YourBuilder>`: the class type is derived from
 * the builder, so you only name the builder and the data properties the method sets.
 * This type remains exported for backward compatibility.
 *
 * @template B - The current builder instance type (usually `this`)
 * @template T - The class type being built
 * @template S - A data-property key or class path
 */
export type ClassBuilderStep<B, T extends object, S extends keyof T | ClassPath<T>> = ClassBuilderWithProperty<B, T, S>;

/**
 * Brands T's data properties one key at a time and intersects the results, matching the shape
 * that chaining single-key `ClassBuilderWithProperty` applications actually produces - rather
 * than one `Pick` over the whole key union. The two are structurally equivalent for concrete
 * types, but not always provably assignable to each other when compared against an unresolved
 * polymorphic `this`, which is what `ClassBuilderWith` is typically instantiated with. Used by
 * `ClassBuilderWith` only - `ClassBuilderWithProperty` keeps the plain single-`Pick` formula
 * above, since code overrides it with a still-generic key parameter (`ClassBuilderStep<this, T, K>`)
 * far more often than with an explicit key union, and the plain formula is the one that stays
 * comparable against a deferred `K`.
 * @internal
 */
type ClassBuilderWithBrand<T extends object, K extends keyof DataPropertiesOnly<T>> = [K] extends [never]
	? InternalClassBrand<Pick<DataPropertiesOnly<T>, never>>
	: UnionToIntersection<K extends unknown ? InternalClassBrand<Pick<DataPropertiesOnly<T>, K>> : never>;

/**
 * Helper type for factory methods that return a preconfigured class-builder state.
 *
 * @deprecated Prefer `ClassBuilderWith<YourBuilder, "key">` (or `ClassBuilderWith<YourBuilder>`
 * when every data property is set): the class type is derived from the builder.
 * This type remains exported for backward compatibility.
 *
 * @template B - The class-builder instance type
 * @template T - The class type being built
 * @template S - A data-property key or class path (or union) configured by the factory
 */
export type ClassBuilderPreset<
	B,
	T extends object,
	S extends keyof DataPropertiesOnly<T> | ClassPath<T>,
> = ClassBuilderWithProperty<B, T, S>;

/**
 * Helper type for callback-based class-builder composition APIs.
 *
 * @deprecated Prefer `ClassBuilderComposerFromFactory<typeof YourBuilder.createWithDefaults>`,
 * which infers both the callback input and the fully buildable output from a factory.
 * This type remains exported for backward compatibility.
 *
 * @template B - The class-builder instance type
 * @template T - The class type being built
 * @template Preset - Optional preset key/path union already configured before callback execution
 */
export type ClassBuilderComposer<
	B,
	T extends object,
	Preset extends keyof DataPropertiesOnly<T> | ClassPath<T> = never,
> = (
	builder: [Preset] extends [never] ? B : ClassBuilderWithProperty<B, T, Preset>,
) => ClassBuilderWithProperty<B, T, keyof DataPropertiesOnly<T>>;

/**
 * Extracts the class type built by any class-builder type.
 *
 * Hand-written builders are matched nominally against `CeriosClassBuilder`. Class auto
 * builders (`CeriosClassAutoBuilder(Class)`) declare their instance type as
 * `ClassAutoBuilderApi<T> & ClassAutoSetters<T>`, which is not assignable to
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
 * The return type of a class-builder factory or custom method, expressed in terms of the
 * builder itself. Prefer this over `ClassBuilderStep`/`ClassBuilderPreset` in your own code:
 * the class type is derived from the builder, so you only name the builder and the data
 * properties the method sets. Class methods are never counted as properties to set.
 *
 * Works for both hand-written `CeriosClassBuilder` subclasses and `CeriosClassAutoBuilder`
 * subclasses.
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
 * counterpart of {@link ClassBuilderWith}. Use it to annotate a method that wraps
 * `removeRequiredProperty` and/or `removeOptionalProperty`, typically a negative-test helper.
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
 *
 * This infers both the callback input type (including presets/defaults) and the
 * fully-buildable output type directly from the factory return type. The factory may belong
 * to a hand-written `CeriosClassBuilder` subclass or a `CeriosClassAutoBuilder` subclass.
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
 * Helper type to get the value at a specific path in a class, handling optional properties.
 * Only considers data properties (excludes methods).
 * @template T - The class type
 * @template P - The path string
 * @internal
 */
export type ClassPathValue<T, P> = P extends keyof DataPropertiesOnly<T>
	? DataPropertiesOnly<T>[P]
	: P extends `${infer K}.${infer Rest}`
		? K extends keyof DataPropertiesOnly<T>
			? ClassPathValue<NonNullable<DataPropertiesOnly<T>[K]>, Rest>
			: never
		: never;

/**
 * Type-safe builder specifically designed for classes.
 * This builder automatically instantiates the target class and provides:
 * - Compile-time validation that works with class methods
 * - Automatic runtime validation of nested class instances
 * - Preservation of decorators and class methods
 *
 * Example usage:
 * ```typescript
 * class Person {
 *   name!: string;
 *   age!: number;
 *   email?: string;
 *
 *   constructor(data?: Partial<Person>) {
 *     if (data) Object.assign(this, data);
 *   }
 *
 *   greet() { return `Hello, I'm ${this.name}`; }
 * }
 *
 * const builder = new CeriosClassBuilder(Person);
 * const person = builder
 *   .setProperty('name', 'John')
 *   .setProperty('age', 30)
 *   .build();
 * ```
 *
 * @template T - The class type being built
 */
/**
 * Merged declaration giving every `CeriosClassBuilder` the phantom target marker, so
 * `ClassBuilderWith<this, K>` can resolve what the builder builds. Adds no runtime members.
 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging -- phantom type-only marker, no runtime members
export interface CeriosClassBuilder<T extends object> extends BuilderTargetMarker<T> {}

/**
 * @deprecated Will be removed in the next major version. Migrate to `CeriosClassAutoBuilder(Class)`,
 * which generates every setter automatically with the same compile-time safety — see
 * MIGRATION.md for a per-feature guide (including how a director replaces `setNestedProperty`).
 */
export class CeriosClassBuilder<T extends object> {
	/**
	 * Optional static template defining which data properties are required.
	 * Subclasses can set this to specify required fields, which will be preserved
	 * when calling clearOptionalProperties().
	 *
	 * @deprecated Prefer passing required fields via subclass constructor and `super(...)`
	 * or setting them at runtime with `setRequiredFields()`.
	 *
	 * @example
	 * ```typescript
	 * class PersonBuilder extends CeriosClassBuilder<Person> {
	 *   static requiredDataProperties = ['name', 'age'] as const;
	 * }
	 * ```
	 */
	static requiredDataProperties?: ReadonlyArray<string>;

	/**
	 * The class constructor to instantiate when building.
	 * @private
	 */
	private readonly _classConstructor: ClassConstructor<T>;

	/**
	 * The current partial state of the object being built.
	 * @private
	 */
	protected readonly _actual: Partial<T>;

	/**
	 * Custom validators that run during build.
	 * @private
	 */
	private _validators: Array<(obj: Partial<T>) => boolean | string> = [];

	/**
	 * Instance-level required fields that can be populated dynamically.
	 * This allows adding required fields at runtime via the setRequiredFields method.
	 * @private
	 */
	private _requiredFields: Set<string> = new Set();

	/**
	 * Creates a new class builder instance.
	 * @param classConstructor - The class constructor to use for building
	 * @param data - Optional initial data
	 * @param _validators - Optional array of validators to preserve across instances
	 * @param _requiredFields - Optional required fields to preserve across instances
	 */
	protected constructor(
		classConstructor: ClassConstructor<T>,
		data: Partial<T> = {},
		_validators?: Array<(obj: Partial<T>) => boolean | string>,
		_requiredFields?: ReadonlyArray<ClassPath<T>> | Set<string>,
	) {
		// Seed data bypasses `setProperty`, so it needs the same getter-only guard here.
		for (const key of Object.keys(data)) {
			assertNotGetterOnly(classConstructor, key);
		}
		this._classConstructor = classConstructor;
		this._actual = data;
		if (_validators) {
			this._validators = [..._validators];
		}
		if (_requiredFields) {
			this._requiredFields =
				_requiredFields instanceof Set ? new Set(_requiredFields) : new Set([..._requiredFields] as string[]);
		}
	}

	/**
	 * Gets the class constructor for this builder.
	 *
	 * Protected rather than private so `instantiateBuilder` overrides can read it from the
	 * instance instead of capturing it, which is what lets the class auto builder's runtime
	 * class hold no per-factory-call state.
	 */
	protected getClassConstructor(): ClassConstructor<T> {
		return this._classConstructor;
	}

	/**
	 * Creates a new instance of the builder with updated data.
	 * Subclasses can override this to return the correct subclass type.
	 * @private
	 */
	private createBuilder(data: Partial<T>): this {
		return this.instantiateBuilder(data, this._validators, this._requiredFields);
	}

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
	 * Instantiates the target class from the current state.
	 *
	 * The single copy of what used to be an identical eight-line block in all eight build
	 * variants. Values the constructor derived from the data are left alone; the rest are
	 * assigned afterwards, per key - see `shouldAssign`.
	 */
	private instantiate(validatedBy?: string): T {
		const ctor = this.getClassConstructor();
		// Constructed from a copy: handing `this._actual` to the constructor made the built instance
		// alias the builder's own nested state, so mutating the result mutated the builder -
		// and `buildDeepFrozen()` froze the builder in place, silently dropping every later
		// write. The object builder does the same through `snapshot()`.
		const { instance, data, readKeys } = constructRecordingReads(ctor, this._actual);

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
			if (shouldAssign(ctor, instance, data, key, readKeys === null || readKeys.has(key))) {
				(instance as Partial<T>)[key] = data[key];
			}
		}

		// Only the build variants that validate pass their name. The instance validators see
		// the finished instance, before a frozen or sealed variant hardens it.
		if (validatedBy !== undefined && this._validators.some((validator) => INSTANCE_VALIDATORS.has(validator))) {
			throwIfInvalid(validatedBy, [], () =>
				runValidatorsAgainst(this._validators, instance, (validator) => !INSTANCE_VALIDATORS.has(validator)),
			);
		}

		return instance;
	}

	/**
	 * The single construction seam used by every copy-on-write method.
	 *
	 * By default this calls the subclass constructor with the internal 4-argument shape,
	 * which requires the subclass to accept it. Subclasses whose constructor has a
	 * different signature - such as the class auto builders, where users write
	 * `constructor(data?)` - override this to build the copy without invoking a
	 * constructor at all.
	 *
	 * @param data - The state for the new builder
	 * @param validators - Validators to carry over
	 * @param requiredFields - Required fields to carry over
	 * @returns A new builder instance of the same concrete type
	 */
	protected instantiateBuilder(
		data: Partial<T>,
		validators: Array<(obj: Partial<T>) => boolean | string>,
		requiredFields: ReadonlyArray<ClassPath<T>> | Set<string>,
	): this {
		const BuilderClass = this.constructor as new (
			classConstructor: ClassConstructor<T>,
			data: Partial<T>,
			validators?: Array<(obj: Partial<T>) => boolean | string>,
			requiredFields?: ReadonlyArray<ClassPath<T>> | Set<string>,
		) => this;
		return new BuilderClass(this._classConstructor, data, validators, requiredFields);
	}

	/**
	 * Sets a property value and returns a new builder instance with updated type state.
	 * @template K - The property key being set
	 * @param key - The property key to set
	 * @param value - The value to assign to the property
	 * @returns A new builder instance with the property set
	 * @protected
	 */
	protected setProperty<K extends keyof DataPropertiesOnly<T>>(
		key: K,
		value: DataPropertiesOnly<T>[K],
	): ClassBuilderWithProperty<this, T, K>;
	/**
	 * Fallback overload for generic subclass scenarios where TypeScript cannot
	 * resolve `keyof DataPropertiesOnly<T>` from a literal key.
	 * This keeps fluent APIs ergonomic in shared generic base builders.
	 * @protected
	 */
	protected setProperty<K extends keyof T & string>(key: K, value: T[K]): ClassBuilderWithProperty<this, T, K>;
	protected setProperty<K extends keyof DataPropertiesOnly<T>>(
		key: K,
		value: DataPropertiesOnly<T>[K],
	): ClassBuilderWithProperty<this, T, K>;
	protected setProperty<K extends keyof T & string>(key: K, value: T[K]): ClassBuilderWithProperty<this, T, K> {
		assertSafeKey(key);
		assertNotGetterOnly(this.getClassConstructor(), key);
		const newBuilder = this.createBuilder({
			...this._actual,
			// Copied on the way in: the caller keeps the original, and changing it later must
			// not change what this builder builds.
			[key]: deepClone(value),
		});
		return newBuilder as ClassBuilderWithProperty<this, T, K>;
	}

	/**
	 * Sets multiple properties at once.
	 * @template K - The property keys being set
	 * @param props - Object with properties to set
	 * @returns A new builder instance with the properties set
	 * @protected
	 */
	protected setProperties<K extends keyof DataPropertiesOnly<T>>(
		props: Pick<DataPropertiesOnly<T>, K>,
	): ClassBuilderWithProperty<this, T, K> {
		for (const key of Object.keys(props)) {
			assertSafeKey(key);
			assertNotGetterOnly(this.getClassConstructor(), key);
		}
		const newBuilder = this.createBuilder({
			...this._actual,
			...deepCloneState(props),
		});
		return newBuilder as ClassBuilderWithProperty<this, T, K>;
	}

	/**
	 * Sets a deeply nested property value and returns a new builder instance with updated type state.
	 * This method uses dot notation to set nested properties in a type-safe way.
	 * Only supports data properties (excludes methods).
	 *
	 * @template P - The property path (e.g., "address.city")
	 * @param path - The dot-notation path to the property
	 * @param value - The value to assign to the nested property
	 * @returns A new builder instance with the nested property set
	 * @protected
	 *
	 * @example
	 * ```typescript
	 * class Address {
	 *   street!: string;
	 *   city!: string;
	 * }
	 * class Person {
	 *   name!: string;
	 *   address!: Address;
	 * }
	 * const builder = new CeriosClassBuilder(Person);
	 * const person = builder
	 *   .setNestedProperty('address.city', 'New York')
	 *   .build();
	 * ```
	 */
	protected setNestedProperty<P extends ClassPath<T>>(
		path: P,
		value: ClassPathValue<T, P>,
	): ClassBuilderWithProperty<this, T, P> {
		assertSafePath(path as string);
		const keys = (path as string).split(".");
		// Only the root key lands on the target class; deeper segments live on nested values.
		assertNotGetterOnly(this.getClassConstructor(), keys[0]);
		const newActual = deepCloneState(this._actual);

		let current = newActual as Record<string, unknown>;
		for (let i = 0; i < keys.length - 1; i++) {
			const key = keys[i];
			const existing = current[key];
			if (!(key in current) || typeof existing !== "object" || existing === null) {
				current[key] = {};
			}
			// No clone here: `newActual` is already a fresh deep clone, so `existing` is
			// private to this builder. Re-cloning made the cost O(depth x size).
			current = current[key] as Record<string, unknown>;
		}

		current[keys[keys.length - 1]] = deepClone(value);

		const newBuilder = this.createBuilder(newActual);
		return newBuilder as ClassBuilderWithProperty<this, T, P>;
	}

	/**
	 * Sets the required fields for this builder instance.
	 * This allows you to dynamically define which fields are required.
	 *
	 * @param fields - Array of dot-notation paths to required fields
	 * @returns The builder instance for chaining
	 *
	 * @example
	 * ```typescript
	 * const builder = PersonBuilder.create()
	 *   .setRequiredFields(['name', 'age'])
	 *   .setProperty('name', 'John')
	 *   .setProperty('age', 30)
	 *   .buildWithoutCompileTimeValidation();
	 * ```
	 */
	setRequiredFields(fields: ReadonlyArray<ClassPath<T>> | RequiredFieldsRecord<DataPropertiesOnly<T>>): this {
		return this.instantiateBuilder(this._actual, this._validators, new Set(toRequiredPaths(fields)));
	}

	/**
	 * Gets the combined required fields from both the static template and instance-level fields.
	 * If instance-level fields are set via setRequiredFields(), they are combined with static fields.
	 * @private
	 */
	private getRequiredTemplate(): ReadonlyArray<string> {
		const ctor = this.constructor as typeof CeriosClassBuilder;
		const staticFields = ctor.requiredDataProperties ?? [];
		const instanceFields = Array.from(this._requiredFields);

		// If instance fields are explicitly set and not empty, combine with static
		// Otherwise just use static fields
		if (instanceFields.length > 0) {
			return [...new Set([...staticFields, ...instanceFields])];
		}
		return staticFields;
	}

	/**
	 * Validates that all fields in the required template have been set.
	 * @private
	 */
	private validateRequiredFields(): string[] {
		return findMissingRequiredFields(this._actual, this.getRequiredTemplate());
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
	 * const builder = PersonBuilder.create()
	 *   .addValidator(obj => obj.age ? obj.age >= 18 : 'Age must be 18 or older')
	 *   .addValidator(obj => obj.email?.includes('@') || 'Invalid email format')
	 *   .setProperty('age', 20)
	 *   .setProperty('email', 'user@example.com')
	 *   .build();
	 * ```
	 */
	addValidator(validator: (obj: Partial<T>) => boolean | string): this {
		return this.instantiateBuilder(this._actual, [...this._validators, validator], this._requiredFields);
	}

	/**
	 * Adds a validator that checks the built instance.
	 *
	 * A validator added with `addValidator()` runs before the class is instantiated and
	 * receives the values collected so far, so it cannot call a method, read a getter, or see
	 * anything the constructor derives. This one runs afterwards, on the instance the build
	 * method is about to return.
	 *
	 * It returns the same as an `addValidator()` validator: `true` when valid, `false` or an
	 * error message when not. It runs in the build variants that validate at runtime
	 * (`build()`, `buildWithoutCompileTimeValidation()`, and the frozen and sealed variants),
	 * after the required-field check and the `addValidator()` validators have passed. It does
	 * not run in `buildUnsafe()`, `buildWithoutRuntimeValidation()` or `buildPartial()`.
	 *
	 * @param validator - Function that validates the built instance
	 * @returns The builder instance for chaining
	 * @throws {CeriosBuilderError} From the build method, if the validator does not return `true`
	 *
	 * @example
	 * ```typescript
	 * const order = OrderBuilder.create()
	 *   .addInstanceValidator(order => order.total >= 0 || 'Total must not be negative')
	 *   .lines([{ price: 10 }])
	 *   .discount(5)
	 *   .build();
	 * ```
	 */
	addInstanceValidator(validator: (instance: T) => boolean | string): this {
		// Kept in the same list as the `addValidator()` validators, behind a wrapper that is
		// marked as running on the instance. A list of its own would have to be passed through
		// `instantiateBuilder`, whose signature subclasses override and the deprecated builder's
		// subclass constructors receive. The wrapper is new on every call, so the caller's own
		// function is never marked and can still be passed to `addValidator()` as well.
		const onInstance = (instance: Partial<T>): boolean | string => validator(instance as T);
		// The failure message names the validator ("Validator #0 (isAdult) returned false").
		Object.defineProperty(onInstance, "name", { value: validator.name, configurable: true });
		INSTANCE_VALIDATORS.add(onInstance);
		return this.instantiateBuilder(this._actual, [...this._validators, onInstance], this._requiredFields);
	}

	/**
	 * Runs all custom validators and returns any error messages.
	 * @private
	 */
	private runValidators(): ValidatorFailures {
		// The instance validators wait for the instance; see `instantiate`.
		const onInstance = (validator: (obj: Partial<T>) => boolean | string): boolean =>
			INSTANCE_VALIDATORS.has(validator);
		if (this._validators.every(onInstance)) {
			return runValidatorsAgainst(this._validators, this._actual, onInstance);
		}
		// A copy, not the live state: a validator that changes what it is given (sorting an
		// array in place is enough) must not change the builder.
		return runValidatorsAgainst(this._validators, deepCloneState(this._actual), onInstance);
	}

	/**
	 * Removes an optional property from the builder.
	 * Only works with optional data properties (those that can be undefined).
	 * Methods are automatically excluded.
	 *
	 * @template K - The optional property key to remove
	 * @param key - The property key to remove
	 * @returns A new builder instance without the specified property
	 *
	 * @example
	 * ```typescript
	 * class Person {
	 *   name!: string;
	 *   email?: string;
	 * }
	 * const builder = PersonBuilder.create()
	 *   .setProperty('name', 'John')
	 *   .setProperty('email', 'john@example.com')
	 *   .removeOptionalProperty('email');
	 * // Email is now removed from the builder
	 * ```
	 */
	removeOptionalProperty<K extends OptionalKeys<DataPropertiesOnly<T>>>(key: K): this {
		const newData = { ...this._actual };
		delete newData[key as keyof T];
		return this.createBuilder(newData);
	}

	/**
	 * Removes a required data property from the builder - typically to produce an invalid
	 * instance for a negative test. For an optional property, use `removeOptionalProperty`.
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
	 * const withoutName = PersonBuilder.create()
	 *   .setProperty('name', 'John')
	 *   .setProperty('age', 30)
	 *   .removeRequiredProperty('name')
	 *   .buildUnsafe();
	 * ```
	 */
	removeRequiredProperty<K extends RequiredKeys<DataPropertiesOnly<T>>>(key: K): this & RemovedRequiredProperties<K> {
		const newData = { ...this._actual };
		delete newData[key as keyof T];
		return this.createBuilder(newData);
	}

	/**
	 * Removes every data property that is not one of the builder's runtime required fields -
	 * the static `requiredDataProperties` plus the fields passed to the constructor or to
	 * `setRequiredFields()`. A nested required path keeps its whole root property.
	 *
	 * "Required" here means that list, not the type: types do not exist at runtime, so without
	 * configured required fields every property is removed. The compile-time check cannot see
	 * the clearing, so `build()` still compiles on the returned builder.
	 *
	 * @returns A new builder instance holding only the configured required fields
	 *
	 * @example
	 * ```typescript
	 * class Person {
	 *   name!: string;      // required
	 *   age!: number;       // required
	 *   email?: string;     // optional
	 *   phone?: string;     // optional
	 * }
	 * class PersonBuilder extends CeriosClassBuilder<Person> {
	 *   static requiredDataProperties = ['name', 'age'] as const;
	 * }
	 * const builder = PersonBuilder.create()
	 *   .setProperty('name', 'John')
	 *   .setProperty('age', 30)
	 *   .setProperty('email', 'john@example.com')
	 *   .setProperty('phone', '555-1234')
	 *   .clearOptionalProperties();
	 * // Only name and age are preserved, email and phone are cleared
	 * ```
	 */
	clearOptionalProperties(): this {
		// Keep only properties in the required list; a nested path keeps its root object.
		return this.createBuilder(pickRequiredRoots(this._actual, this.getRequiredTemplate()));
	}

	/**
	 * Adds a value to an array property.
	 * @template K - The array property key
	 * @template V - The array element type
	 * @param key - The array property key
	 * @param value - The value to add to the array
	 * @returns A new builder instance with the value added
	 */
	addToArrayProperty<
		K extends {
			[P in keyof DataPropertiesOnly<T>]: NonNullable<DataPropertiesOnly<T>[P]> extends Array<unknown> ? P : never;
		}[keyof DataPropertiesOnly<T>],
		V extends (DataPropertiesOnly<T>[K] extends Array<infer U>
			? U
			: DataPropertiesOnly<T>[K] extends Array<infer U> | undefined
				? U
				: never),
	>(key: K, value: V): ClassBuilderWithProperty<this, T, K> {
		assertSafeKey(key);
		assertNotGetterOnly(this.getClassConstructor(), key);
		const currentArray = (this._actual[key as keyof T] as Array<V> | undefined) ?? [];
		const newBuilder = this.createBuilder({
			...this._actual,
			[key]: [...currentArray, deepClone(value)],
		});
		return newBuilder as ClassBuilderWithProperty<this, T, K>;
	}

	/**
	 * Builds the final class instance with compile-time and runtime validation.
	 * - Compile-time: TypeScript enforces all data properties are set
	 * - Runtime: Validates required fields and custom validators
	 *
	 * @returns The fully built and validated class instance
	 * @throws {Error} If required fields are missing or validation fails
	 */
	build<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): T {
		const builder = asClassBuilder<T>(this);
		builder.assertValid("build");

		const instance = builder.instantiate("build");
		return instance;
	}

	/**
	 * Builds the final class instance with only compile-time validation, skipping runtime checks.
	 * Use this when you want TypeScript safety but need to skip runtime validation for performance.
	 *
	 * - Compile-time: TypeScript enforces all data properties are set
	 * - Runtime: No validation
	 *
	 * @returns The fully built class instance
	 */
	buildWithoutRuntimeValidation<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): T {
		const instance = asClassBuilder<T>(this).instantiate();
		return instance;
	}

	/**
	 * Builds the final class instance with only runtime validation, skipping compile-time checks.
	 * Use this when building from external data where compile-time checks aren't possible.
	 *
	 * - Compile-time: No TypeScript enforcement
	 * - Runtime: Validates required fields and custom validators
	 *
	 * @returns The fully built class instance
	 * @throws {Error} If required fields are missing or validation fails
	 */
	buildWithoutCompileTimeValidation(): T {
		this.assertValid("buildWithoutCompileTimeValidation");

		const instance = this.instantiate("buildWithoutCompileTimeValidation");
		return instance;
	}

	/**
	 * Builds the class instance without any validation.
	 * Use only when you're certain the object is valid.
	 *
	 * @returns The built class instance (may be incomplete)
	 */
	buildUnsafe(): T {
		const instance = this.instantiate();
		return instance;
	}

	/**
	 * Builds a partial object (may not have all required fields).
	 *
	 * @returns The partially built object
	 */
	buildPartial(): Partial<T> {
		// Deep-copied, not returned live: a shallow spread still let a caller reach into a
		// nested object and mutate the builder through it.
		return deepCloneState(this._actual);
	}

	/**
	 * Builds and freezes the class instance (shallow freeze).
	 *
	 * @returns The frozen class instance
	 * @throws {Error} If required fields are missing or validation fails
	 */
	buildFrozen<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): Readonly<T> {
		const builder = asClassBuilder<T>(this);
		builder.assertValid("buildFrozen");

		const instance = builder.instantiate("buildFrozen");
		return Object.freeze(instance);
	}

	/**
	 * Builds and deeply freezes the class instance.
	 *
	 * @returns The deeply frozen class instance
	 * @throws {Error} If required fields are missing or validation fails
	 */
	buildDeepFrozen<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): DeepReadonly<T> {
		const builder = asClassBuilder<T>(this);
		builder.assertValid("buildDeepFrozen");

		const instance = builder.instantiate("buildDeepFrozen");
		return deepHarden(instance, "freeze") as DeepReadonly<T>;
	}

	/**
	 * Builds and seals the class instance (shallow freeze).
	 *
	 * @returns The sealed class instance
	 * @throws {Error} If required fields are missing or validation fails
	 */
	buildSealed<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): T {
		const builder = asClassBuilder<T>(this);
		builder.assertValid("buildSealed");

		const instance = builder.instantiate("buildSealed");
		return Object.seal(instance);
	}

	/**
	 * Builds and deeply seals the class instance.
	 *
	 * @returns The deeply sealed class instance
	 * @throws {Error} If required fields are missing or validation fails
	 */
	buildDeepSealed<Self>(this: BuildableThis<Self, InternalClassBrand<WritableDataProperties<T>>>): T {
		const builder = asClassBuilder<T>(this);
		builder.assertValid("buildDeepSealed");

		const instance = builder.instantiate("buildDeepSealed");
		return deepHarden(instance, "seal");
	}

	/**
	 * Creates a new builder instance from an existing class instance.
	 * This is useful for creating builders from existing instances to modify them.
	 *
	 * @param classConstructor - The class constructor to use
	 * @param instance - The existing class instance to create a builder from
	 * @returns A new builder instance initialized with the instance's data
	 *
	 * @example
	 * ```typescript
	 * const existingPerson = new Person({ name: 'John', age: 30 });
	 * const builder = PersonBuilder.from(Person, existingPerson);
	 * const updated = builder.setProperty('age', 31).build();
	 * ```
	 */
	static from<T extends object, B extends new (classConstructor: ClassConstructor<T>, data: Partial<T>) => unknown>(
		this: B,
		classConstructor: ClassConstructor<T>,
		instance: T,
	): InstanceType<B> {
		const clonedData = deepCloneState(instance);
		return new this(classConstructor, clonedData) as InstanceType<B>;
	}

	/**
	 * Creates a clone of the current builder instance.
	 * The clone has the same state but is independent - changes to one won't affect the other.
	 *
	 * @returns A new builder instance with the same state
	 *
	 * @example
	 * ```typescript
	 * const builder1 = PersonBuilder.create().setProperty('name', 'John');
	 * const builder2 = builder1.clone();
	 * // builder2 is independent of builder1
	 * ```
	 */
	clone(): this {
		const clonedData = deepCloneState(this._actual);
		return this.createBuilder(clonedData);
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
function asClassBuilder<T extends object>(receiver: unknown): CeriosClassBuilder<T> {
	return receiver as CeriosClassBuilder<T>;
}
