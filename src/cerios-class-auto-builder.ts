import {
	BaseViewRemovalApi,
	BaseViewSetProperty,
	BuilderInit,
	CommonAutoBuilderApi,
	DirectSetterKey,
	NonDistributive,
	ReservedSetterName,
	assertBuilderInit,
	assertNoRemovedStatic,
	deepCloneState,
	throwRemovedConstructorArguments,
	toRequiredPaths,
	typeOfValue,
} from "./auto-builder-core";
import { CeriosBuilderError } from "./builder-error";
import { registerBuilder } from "./builder-state";
import type { BuilderWithProperty, InternalBuilderBrand } from "./cerios-builder";
import {
	CeriosClassBuilder,
	initialClassState,
	ClassConstructFunction,
	ClassConstructor,
	ClassPath,
	DataPropertiesOnly,
	WritableDataProperties,
} from "./cerios-class-builder";
import { BuilderTargetMarker, IfEquals, IsSingleKey, WritableKeys } from "./types";

/**
 * The class setter maps for T, with each setter accepting `V[K]`. Only writable data
 * properties get a setter.
 *
 * Built the same way as the object auto builder's setter maps - two maps over
 * `keyof NonDistributive<T>`, one filtering and one renaming reserved keys - so Ctrl+Click on a setter
 * opens the class field it sets and hovering it shows that field's JSDoc. See `SetterMaps`
 * in `cerios-auto-builder.ts` for why each modifier is there.
 *
 * @internal
 */
type ClassSetterMaps<T extends object, V> = {
	-readonly [K in keyof NonDistributive<T> as K extends WritableKeys<DataPropertiesOnly<T>>
		? DirectSetterKey<K>
		: never]-?: <Self>(this: Self, value: V[K & keyof V]) => BuilderWithProperty<Self, T, K & keyof T>;
} & {
	-readonly [K in keyof NonDistributive<T> as K extends WritableKeys<DataPropertiesOnly<T>>
		? ReservedSetterName<K>
		: never]-?: <Self>(this: Self, value: V[K & keyof V]) => BuilderWithProperty<Self, T, K & keyof T>;
};

/**
 * Automatic setter methods for class data properties: one bare `<propertyName>`
 * method per **writable** data property of T (methods are excluded automatically, and so
 * are `readonly` properties - which is also what excludes getter-only accessors, since a
 * getter without a setter is indistinguishable from a `readonly` field at the type level).
 *
 * A class's `readonly` fields are its own to establish, through its constructor - seed the
 * builder with `new Builder({ id: "1" })` or `Builder.from(instance)` rather than a setter.
 * External code should only ever write through a public setter (a writable field, or a
 * getter/setter accessor pair).
 *
 * Property names that collide with a builder method (e.g. `build`) get a `Prop`
 * suffix; keys that aren't valid identifiers are set with bracket access.
 * Each setter returns a `BuilderWithProperty` so brand tracking accumulates.
 * Ctrl+Click on a setter opens the class field it sets.
 *
 * @template T - The class type being built
 */
export type ClassAutoSetters<T extends object> = ClassSetterMaps<T, T>;

/**
 * The public API shared by every class auto builder instance.
 *
 * A class auto builder sets a whole root data property, through its generated setter or
 * `setProperty`. Anything finer-grained (nested values, appending to arrays) belongs in a
 * custom method or a director that composes multiple builders.
 *
 * @template T - The class type being built
 */
export interface ClassAutoBuilderApi<T extends object>
	extends
		BuilderTargetMarker<T, WritableDataProperties<T>>,
		CommonAutoBuilderApi<
			T,
			DataPropertiesOnly<T> & object,
			InternalBuilderBrand<WritableDataProperties<T>>,
			ClassPath<T>
		> {
	/**
	 * Adds a validator that checks the built instance, so it can call its methods and read
	 * its getters. `addValidator()` validators run before the class is instantiated and only
	 * see the values collected so far.
	 *
	 * Returns `true` when valid, `false` or an error message when not. Runs in the build
	 * variants that validate at runtime, after the required-field check and the
	 * `addValidator()` validators have passed.
	 *
	 * Generic-`Self` shaped for the same reason as `clone`.
	 */
	addInstanceValidator<Self>(this: Self, validator: (instance: T) => boolean | string): Self;

	/**
	 * Sets one property. Every generated setter calls this; call it yourself for a property
	 * that has no generated setter (a symbol key, or a property named like a `Prop` setter
	 * such as `buildProp`), or for a key computed in a custom method.
	 *
	 * Typed like a generated setter: the value must match the property's type, and the
	 * property counts toward `build()`'s compile-time check. When `key` is a union of keys
	 * (a variable typed `keyof T`), nothing is counted as set, because the compiler cannot
	 * know which key was.
	 *
	 * Only writable data properties are accepted, the same ones that get a generated setter:
	 * not methods, `readonly` fields or getter-only accessors.
	 *
	 * @example
	 * ```typescript
	 * builder.setProperty(entityId, "e-1"); // a symbol-keyed property
	 * ```
	 */
	setProperty<Self, K extends WritableKeys<DataPropertiesOnly<T>> & keyof T>(
		this: Self,
		key: K,
		value: T[K],
	): IsSingleKey<K> extends true ? BuilderWithProperty<Self, T, K> : Self;
}

/**
 * The typed abstract constructor returned by {@link CeriosClassAutoBuilder}.
 *
 * @template T - The class type being built
 */
export type ClassAutoBuilderConstructor<T extends object> = (abstract new (
	data?: Partial<DataPropertiesOnly<T>>,
	init?: BuilderInit<T, ClassPath<T>, DataPropertiesOnly<T>, WritableDataProperties<T>>,
) => ClassAutoBuilderApi<T> & ClassAutoSetters<T>) & {
	/**
	 * Creates a builder seeded from an existing instance (deep-cloned).
	 * All data properties count as set, so the builder is immediately buildable.
	 */
	from<R>(
		this: abstract new (data?: Partial<DataPropertiesOnly<T>>) => R,
		instance: T,
	): R & InternalBuilderBrand<DataPropertiesOnly<T>>;
};

/**
 * Constraint for base-builder functions: any class auto builder whose target class
 * extends TBase.
 *
 * A base-class expression cannot reference the class's own type parameter, so a builder
 * generic over every subclass of TBase cannot be written directly. Instead, write shared
 * logic once in a function constrained on this type and apply it on top of each concrete
 * class auto builder. Inside the function, `this` carries concrete setters for every
 * inherited *writable* data property, so shared methods can call them; the derived builder
 * still gets its full setter set from its own `CeriosClassAutoBuilder(Derived)` call.
 *
 * TBase is used purely as a type and may be an abstract class - only the concrete derived
 * classes are ever passed to {@link CeriosClassAutoBuilder}.
 *
 * The view is deliberately narrow, for assignability from every derived builder:
 * - Setter values are `NonNullable`, so a derived class may strengthen an optional base
 *   property to required. A shared method that sets such a strengthened property brands
 *   it as the *base* class's optional flavor, which does not count toward the derived
 *   build gate. Annotate the shared method with `BuilderWith<this, "key">`, which brands the
 *   derived class's property, or set it through the derived builder's own setter.
 * - Of the build/state API only the members every derived builder can satisfy are visible:
 *   `buildPartial`, `buildUnsafe`, `buildWithoutCompileTimeValidation`, and `clone`,
 *   `addValidator`, `addInstanceValidator`, `removeRequiredProperty`, `clearOptionalProperties`,
 *   `setProperty` (writable data properties only) (in the same
 *   generic-`Self` shape the setters use, so they keep returning the concrete builder type).
 *   The validated build variants gate on a brand the base view cannot know, and members like
 *   `setRequiredFields` take types contravariant in TBase; either would reject every derived
 *   builder. `removeOptionalProperty` is left out too: a derived class that strengthens an
 *   optional base property to required no longer accepts that key there.
 *
 * @example
 * ```typescript
 * abstract class BaseEntity { id!: string; }
 * class Order extends BaseEntity { total!: number; }
 *
 * function BaseEntityBuilder<TBuilder extends ClassAutoBuilderBase<BaseEntity>>(Builder: TBuilder) {
 *   abstract class EntityBuilder extends Builder {
 *     newId() { return this.id(crypto.randomUUID()); }
 *   }
 *   return EntityBuilder as BuilderExtension<TBuilder, EntityBuilder>;
 * }
 *
 * class OrderBuilder extends BaseEntityBuilder(CeriosClassAutoBuilder(Order)) {
 *   static create() { return new OrderBuilder(); }
 * }
 * ```
 *
 * @template TBase - The base class the shared logic is written against
 */
export type ClassAutoBuilderBase<TBase extends object> = abstract new (
	// oxlint-disable-next-line typescript/no-explicit-any -- the canonical mixin constraint; `any[]` keeps every concrete auto-builder constructor assignable
	...args: any[]
) => ClassSetterMaps<TBase, { [K in keyof TBase]-?: NonNullable<TBase[K]> }> &
	BuilderTargetMarker<TBase, WritableDataProperties<TBase>> &
	Pick<ClassAutoBuilderApi<TBase>, "buildPartial" | "buildUnsafe" | "buildWithoutCompileTimeValidation"> &
	BaseViewRemovalApi<WritableDataProperties<TBase>> & {
		/** Creates an independent copy of the builder with deep-cloned state. */
		clone<Self>(this: Self): Self;
		/** Adds a custom validator that runs during build; it receives the collected values, without the methods. */
		addValidator<Self>(this: Self, validator: (obj: Partial<DataPropertiesOnly<TBase>>) => boolean | string): Self;
		/** Adds a validator that checks the built instance; see `addInstanceValidator` on the builder. */
		addInstanceValidator<Self>(this: Self, validator: (instance: TBase) => boolean | string): Self;
		/**
		 * Sets one writable base data property, typed like the setters here; see `setProperty` on
		 * the builder. For a property without a generated setter: a symbol key, or a name like
		 * `buildProp`.
		 */
		setProperty: BaseViewSetProperty<TBase, WritableKeys<DataPropertiesOnly<TBase>> & keyof TBase>;
	};

/**
 * The options of {@link CeriosClassAutoBuilder}.
 *
 * @template T - The class being built
 */
export interface ClassAutoBuilderOptions<T extends object> {
	/**
	 * Makes the instance from the values collected so far, instead of `new Class(data)`. Use it
	 * for a class whose constructor does not take one data object (positional parameters, an
	 * abstract base class), or whenever you want to decide yourself how the class is made.
	 *
	 * It receives a copy of the values set so far and must return an instance of the class.
	 * Nothing is assigned to the instance afterwards, so a value `construct` does not pass on is
	 * not on the built instance. It runs in every build method except `buildPartial()`: after the
	 * runtime checks of the validating ones and before the instance validators, or first when a
	 * runtime required field is not set on the builder, so the check can count what it supplies.
	 *
	 * A `readonly` field or a getter has no setter: pass its value in the seed data
	 * (`new PointBuilder({ x: 3, y: 4 })`). With `construct` the seed data may hold a getter's
	 * value as well, since nothing is assigned to the instance.
	 *
	 * The class may have any constructor with `construct`, `private` and `protected` included.
	 *
	 * @example
	 * ```typescript
	 * class Point {
	 *   constructor(readonly x: number, readonly y: number) {}
	 * }
	 *
	 * class PointBuilder extends CeriosClassAutoBuilder(Point, {
	 *   construct: (data) => new Point(data.x ?? 0, data.y ?? 0),
	 * }) {}
	 * ```
	 */
	construct?: ClassConstructFunction<T>;
}

/**
 * Rejects a factory options object with an unknown key or a `construct` that is not a
 * function, where the builder class is declared rather than at the first build.
 *
 * @throws {CeriosBuilderError} with code `INVALID_OPTIONS`
 * @internal
 */
function assertClassAutoBuilderOptions(options: unknown): void {
	if (options === undefined) {
		return;
	}
	const problem = optionsShapeProblem(options) ?? constructProblem((options as { construct?: unknown }).construct);
	if (problem !== undefined) {
		throw new CeriosBuilderError(
			`Invalid CeriosClassAutoBuilder options: ${problem}. The options are { construct?: (data) => instance }.`,
			[],
			[],
			{ code: "INVALID_OPTIONS" },
		);
	}
}

/**
 * What is wrong with the factory options object itself, or `undefined` for a plain object with
 * no other key than `construct`.
 * @internal
 */
function optionsShapeProblem(options: unknown): string | undefined {
	if (options === null || typeof options !== "object") {
		return `expected an object but received ${typeOfValue(options)}`;
	}
	if (Array.isArray(options)) {
		// What the long-removed excluded-keys argument looked like.
		return "received an array. The factory takes no list of keys; every writable data property gets a setter";
	}
	const prototype = Object.getPrototypeOf(options) as { constructor?: { name?: string } } | null;
	if (prototype !== null && prototype !== Object.prototype) {
		return `expected a plain object but received an instance of ${prototype.constructor?.name ?? "a class"}`;
	}
	const unknownKeys = Object.keys(options).filter((key) => key !== "construct");
	if (unknownKeys.length > 0) {
		return `unknown ${unknownKeys.length === 1 ? "key" : "keys"} ${unknownKeys.map((key) => `"${key}"`).join(", ")}`;
	}
	return undefined;
}

/**
 * What is wrong with the `construct` option, or `undefined` when it is absent or a function.
 * @internal
 */
function constructProblem(construct: unknown): string | undefined {
	if (construct !== undefined && typeof construct !== "function") {
		return `construct must be a function but received ${typeOfValue(construct)}`;
	}
	// A class cannot be called without `new`, so it failed at the first build with a bare TypeError.
	if (typeof construct === "function" && isClass(construct)) {
		return `construct must be a function that makes the instance, such as (data) => new ${construct.name}(...), but received the class ${construct.name} itself`;
	}
	return undefined;
}

/**
 * Rejects a first argument that is not a class, where the builder class is declared. An
 * `undefined` class is the usual sign of a circular import, and failed with a `TypeError` about
 * a weak map key.
 *
 * @throws {CeriosBuilderError} with code `INVALID_OPTIONS`
 * @internal
 */
function assertClassArgument(classConstructor: unknown): void {
	if (typeof classConstructor === "function") {
		return;
	}
	const hint =
		classConstructor === undefined
			? " This is usually a circular import: the module that declares the class has not finished loading where the builder is declared."
			: "";
	throw new CeriosBuilderError(
		`CeriosClassAutoBuilder expects a class, but received ${typeOfValue(classConstructor)}.${hint}`,
		[],
		[],
		{ code: "INVALID_OPTIONS" },
	);
}

/**
 * Whether the function is a class, which cannot be called without `new`. Only a class written
 * with the `class` keyword can be recognised; that is the one JavaScript refuses to call.
 * @internal
 */
function isClass(fn: unknown): boolean {
	return /^class\b/.test(Function.prototype.toString.call(fn));
}

/**
 * One runtime class per target class, rather than per factory call.
 *
 * Without this, `CeriosClassAutoBuilder(Person) === CeriosClassAutoBuilder(Person)` is
 * false, so `instanceof` silently fails whenever the factory is called twice for the same
 * class, and every call adds a distinct object shape for the engine to track. Caching is
 * sound because the runtime class captures nothing per call beyond the cache key.
 *
 * @internal
 */
const RUNTIME_CACHE = new WeakMap<object, ClassAutoBuilderConstructor<object>>();

/**
 * The runtime classes made with a `construct` option: one per class and per `construct`
 * function, which is the only other thing the runtime class captures. Calls that pass the same
 * function share the class; an inline arrow function is a new function on every call.
 *
 * @internal
 */
const CONSTRUCT_RUNTIME_CACHE = new WeakMap<object, WeakMap<object, ClassAutoBuilderConstructor<object>>>();

/**
 * Fails a `CeriosClassAutoBuilder` call whose class type could not be inferred.
 *
 * For a generic class (`class Box<T>`) whose constructor takes data that mentions its type
 * parameter, TypeScript cannot choose the type parameter and infers the class type as
 * `object`. The builder would then have no setters, without any error. This check turns that
 * into an error at the call: the property name is the fix,
 * `CeriosClassAutoBuilder<Box<number>>(Box)`.
 *
 * It is the `this` parameter of the overloads, not part of a parameter type: there it takes no
 * part in inferring T, which an intersection with the constructor parameter would change.
 *
 * @template T - The inferred class type
 * @internal
 */
type ClassTypeInferred<T, Result> = IfEquals<
	T,
	object,
	{
		readonly "Pass the class type as a type argument, e.g. CeriosClassAutoBuilder<Box<number>>(Box)": never;
	},
	Result
>;

/**
 * Creates a base class with automatic bare-name setters for every **writable** data
 * property of the class T. Building instantiates the real class, so methods, getters, and
 * decorators are preserved. Methods, getter-only accessors, and `readonly` fields get no
 * setter - a class's `readonly` fields are established through its constructor, so seed them
 * with `new Builder({ ... })` or `Builder.from(instance)`. Extend the returned class and add
 * ordinary methods for any custom logic.
 *
 * @example
 * ```typescript
 * class Person {
 *   name!: string;
 *   age!: number;
 *   constructor(data?: Partial<Person>) { if (data) Object.assign(this, data); }
 *   greet(): string { return `Hi, ${this.name}`; }
 * }
 *
 * class PersonBuilder extends CeriosClassAutoBuilder(Person) {
 *   static create(): PersonBuilder { return new PersonBuilder(); }
 * }
 *
 * const person = PersonBuilder.create().name("Alice").age(30).build();
 * person.greet(); // "Hi, Alice"
 * ```
 *
 * Custom methods use a name of their own (`asAdult`, `trimmedName`) and delegate to the
 * generated setter — a custom method cannot reuse a data property's exact name, because
 * the method would shadow the setter it needs to call.
 *
 * Without options, the class is made with `new Class(data)`, so its constructor must accept
 * one optional data object. For any other constructor, pass `construct`; see
 * {@link ClassAutoBuilderOptions}.
 *
 * @param classConstructor - The class constructor to instantiate on build
 * @param options - `construct`, to make the instance yourself
 * @template T - The class type to build
 * @returns An abstract base class to extend
 * @throws {CeriosBuilderError} with code `INVALID_OPTIONS` for an unknown option, or a
 * `construct` that is not a function or is a class
 */
export function CeriosClassAutoBuilder<T extends object>(
	classConstructor: ClassConstructor<T>,
	options?: NoInfer<ClassAutoBuilderOptions<T>>,
): ClassTypeInferred<T, ClassAutoBuilderConstructor<T>>;
/**
 * Creates a class auto builder for a class whose constructor does not take one data object,
 * such as positional parameters or an abstract class. `construct` makes the instance.
 *
 * @param classConstructor - The class being built; with `construct`, any constructor shape
 * @param options - `construct`, which makes the instance from the collected values
 * @template T - The class type to build
 * @returns An abstract base class to extend
 */
export function CeriosClassAutoBuilder<T extends object>(
	classConstructor: abstract new (...args: never[]) => T,
	options: NoInfer<Required<ClassAutoBuilderOptions<T>>>,
): ClassTypeInferred<T, ClassAutoBuilderConstructor<T>>;
/**
 * Creates a class auto builder for a class whose constructor is `private` or `protected`, so
 * only the class itself can make an instance (`Token.of(value)`). `construct` makes it.
 *
 * @param classConstructor - The class being built
 * @param options - `construct`, which makes the instance from the collected values
 * @template T - The class type to build
 * @returns An abstract base class to extend
 */
export function CeriosClassAutoBuilder<T extends object>(
	classConstructor: { readonly prototype: T },
	options: NoInfer<Required<ClassAutoBuilderOptions<T>>>,
): ClassTypeInferred<T, ClassAutoBuilderConstructor<T>>;
export function CeriosClassAutoBuilder<T extends object>(
	classConstructorArgument: { readonly prototype: T },
	options?: ClassAutoBuilderOptions<T>,
): ClassAutoBuilderConstructor<T> {
	assertClassArgument(classConstructorArgument);
	assertClassAutoBuilderOptions(options);
	// Without `construct` only a constructor that takes the data object gets here (the first
	// overload). With it, the constructor is never called by the builder, only used for
	// `instanceof` and its prototype, so a private one is fine.
	const classConstructor = classConstructorArgument as unknown as ClassConstructor<T>;
	const construct = options?.construct;
	const cacheForClass = construct === undefined ? RUNTIME_CACHE : CONSTRUCT_RUNTIME_CACHE.get(classConstructor);
	const cached = cacheForClass?.get(construct ?? classConstructor);
	if (cached) {
		return cached as ClassAutoBuilderConstructor<T>;
	}

	class ClassAutoBuilderRuntime extends CeriosClassBuilder<T> {
		public constructor(
			data?: Partial<T>,
			init: BuilderInit<T, ClassPath<T>, DataPropertiesOnly<T>, WritableDataProperties<T>> = {},
		) {
			assertNoRemovedStatic(new.target, "requiredDataProperties");
			if (typeof data === "function") {
				throwRemovedConstructorArguments(
					"A class was passed as the builder's first argument. The target class is given once, to CeriosClassAutoBuilder(Class); the builder takes (data, options).",
				);
			}
			// Required fields and validators are read by name, so the positional order of the
			// base constructor stays an implementation detail rather than a trap.
			assertBuilderInit(init);
			const state = initialClassState<T>(
				classConstructor,
				// The seed is copied: the caller keeps the object it passed in, and changing it
				// later must not change what this builder builds.
				deepCloneState(data ?? {}),
				init.requiredFields === undefined ? undefined : new Set(toRequiredPaths(init.requiredFields)),
				[...(init.validators ?? [])],
				construct,
			);
			super();
			// The builder callers see is the setter proxy. Copy-on-write never runs this
			// constructor again (see `forkBuilder`), and carries the class in the state.
			return registerBuilder(this, state);
		}
	}

	const Runtime = ClassAutoBuilderRuntime as unknown as {
		from: <R>(instance: T) => R;
	} & (new (data?: Partial<T>) => unknown);

	Runtime.from = function <R>(this: new (data?: Partial<T>) => R, instance: T): R {
		return new this(deepCloneState(instance));
	};

	const runtime = ClassAutoBuilderRuntime as unknown as ClassAutoBuilderConstructor<object>;
	if (construct === undefined) {
		RUNTIME_CACHE.set(classConstructor, runtime);
	} else {
		const byConstruct = CONSTRUCT_RUNTIME_CACHE.get(classConstructor) ?? new WeakMap();
		byConstruct.set(construct, runtime);
		CONSTRUCT_RUNTIME_CACHE.set(classConstructor, byConstruct);
	}

	return ClassAutoBuilderRuntime as unknown as ClassAutoBuilderConstructor<T>;
}
