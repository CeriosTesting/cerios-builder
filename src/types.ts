/**
 * Type-only marker carried by every builder: the type it builds, and the properties a setter can
 * set. Neither property exists at run time; both are declared optional and never assigned.
 *
 * This exists so `BuilderWith` can read these types through an *indexed access*
 * (`B["~target"]`) rather than a conditional type. Conditional types stay deferred when applied
 * to the polymorphic `this` type, which would make `BuilderWith<this, "name">` unusable inside a
 * builder method; an indexed access resolves against `this`'s constraint and works.
 *
 * The keys are strings, not symbols. A declaration file written for code that uses a builder
 * type (`declaration: true`, project references) may have to spell out these properties, and
 * it can only name a symbol the code imports. The `~` keeps them out of the way: no type has a
 * property of that name, and editors list such names last.
 *
 * @internal
 */
export interface BuilderTargetMarker<T, Settable = T> {
	/** Type-only: the type this builder builds. Never set at run time. */
	readonly "~target"?: T;
	/**
	 * Type-only: the properties a setter can set, which `build()` checks: `T` for an object
	 * builder, `WritableDataProperties<T>` for a class builder. Never set at run time.
	 */
	readonly "~settable"?: Settable;
}

/**
 * Reads the target type out of a builder type by indexed access. Uses `& {}` (an
 * intersection, which resolves on `this`) rather than `NonNullable`'s conditional form.
 * @internal
 */
export type TargetOfMarker<B extends BuilderTargetMarker<object>> = B["~target"] & {};

/**
 * Reads the properties a setter can set out of a builder type, by indexed access like
 * {@link TargetOfMarker}.
 *
 * Unlike a key union read from `this` (`keyof TargetOfMarker<this>`), this resolves inside a
 * builder method: TypeScript checks a value against `this[K]` through `this`'s constraint, the
 * builder class. So `BuilderWith<this>` can be checked where it is written.
 * @internal
 */
export type SettableOfMarker<B extends BuilderTargetMarker<object>> = B["~settable"] & {};

/**
 * A class type with its methods left out: the data properties the class builders collect,
 * check and build from. Getters stay, since TypeScript cannot tell them apart from fields.
 */
export type DataPropertiesOnly<T> = {
	[K in keyof T as T[K] extends (...args: never[]) => unknown ? never : K]: T[K];
};

/**
 * The keys of what builder B builds that a helper type can count as set: every key for an
 * object builder, the writable data properties for a class builder. Read from the builder's
 * {@link BuilderTargetMarker}.
 *
 * @internal
 */
export type SettableKeysOf<B extends BuilderTargetMarker<object>> = keyof SettableOfMarker<B>;

/**
 * Unique symbol keying the phantom "removed required properties" marker.
 * @internal
 */
declare const __removed: unique symbol;

/**
 * Unique symbols branding the two members of {@link MissingRequiredProperties}.
 * @internal
 */
declare const __missingRequiredProperties: unique symbol;
declare const __unbuildable: unique symbol;

/**
 * Phantom marker added by `removeRequiredProperty(key)`, recording which required
 * properties were removed. A builder carrying it cannot use the compile-time-validated
 * build variants until it is rebuilt from a builder that still has the property.
 *
 * The removed keys are carried as object keys rather than as a union, so removing two
 * properties in a row (an intersection of two markers) keeps both keys instead of
 * collapsing to `never`.
 *
 * The keys are optional so a builder missing some of the listed properties still fits a
 * marker listing more. Inside a builder's own method, `this.removeRequiredProperty("a")
 * .removeRequiredProperty("b")` is typed with only the last marker (the second call's `this`
 * return re-resolves to the bare polymorphic `this`), yet it must satisfy a method annotated
 * `BuilderWithout<this, "a" | "b", YourBuilder>`; with required keys it would not. Any marker
 * still fails the build gate, and the build error still names every key it lists.
 *
 * Never present at runtime - the property is declared optional and never assigned.
 *
 * @template K - The removed required property keys
 */
export interface RemovedRequiredProperties<K extends PropertyKey> {
	readonly [__removed]?: { readonly [P in K]?: true };
}

/**
 * Satisfied only by builders that never removed a required property.
 * @internal
 */
export interface NoRemovedRequiredProperties {
	readonly [__removed]?: never;
}

/**
 * `B` marked as missing the required keys `K`, or plain `B` when `K` is empty. Used by
 * `BuilderWithout`. The empty case must not add the marker:
 * `RemovedRequiredProperties<never>` still fails the build gate.
 * @internal
 */
export type WithRemovedRequiredProperties<B, K extends PropertyKey> = [K] extends [never]
	? B
	: B & RemovedRequiredProperties<K>;

/**
 * The required property keys removed from a builder via `removeRequiredProperty`.
 * @internal
 */
export type RemovedKeysOf<B> = [B] extends [{ readonly [__removed]?: infer R }] ? keyof (R & {}) : never;

/**
 * Shown when you call `build()` (or `buildFrozen()`, `buildSealed()`, ...) before every
 * required property is set. The listed properties are the ones still missing:
 *
 * ```text
 * The 'this' context of type 'BuilderWithProperty<UserBuilder, User, "id">' is not assignable
 * to method's 'this' of type 'MissingRequiredProperties<"name" | "role">'.
 * ```
 *
 * How to fix it:
 * - Set the listed properties before building: `.name("Alice").role("admin").build()`.
 * - A property listed because `removeRequiredProperty` removed it: build from the builder you
 *   had before the removal (builders never change, so that one is unaffected).
 * - The incomplete object is what you want (for example in a negative test): use
 *   `buildUnsafe()` or `buildPartial()`, which skip this check.
 *
 * @template K - The required properties that are not set yet
 */
// Implementation note: deliberately a union of two branded copies of the keys rather than an
// object type. No builder can ever be assignable to it, and TypeScript then reports the error
// in a single line. An object type adds a "Property ... is missing" line that repeats the whole
// builder type, and a single branded key adds a "... is not assignable to type '"name"'" line;
// a union target is not elaborated, so the second brand keeps it a union even for one key.
export type MissingRequiredProperties<K extends PropertyKey> =
	| (K & { readonly [__missingRequiredProperties]: never })
	| (K & { readonly [__unbuildable]: never });

/**
 * Keys whose `?` modifier is absent, i.e. the keys brand assignability demands.
 *
 * Differs from {@link RequiredKeys} for a required property whose type includes `undefined`
 * (`a: string | undefined`): `RequiredKeys` excludes it, while the build gate still demands it.
 * @internal
 */
export type DemandedKeys<T> = {
	// oxlint-disable-next-line typescript/no-empty-object-type -- `{}` is the probe for an optional key, not a value type
	[K in keyof T]-?: {} extends Pick<T, K> ? never : K;
}[keyof T];

/**
 * Helper type to extract optional keys from a type.
 * Returns keys where the property can be undefined.
 *
 * @template T - The type to extract optional keys from
 */
export type OptionalKeys<T> = {
	[K in keyof T]-?: undefined extends T[K] ? K : never;
}[keyof T];

/**
 * Helper type to extract required keys from a type.
 * The complement of {@link OptionalKeys}.
 *
 * @template T - The type to extract required keys from
 */
export type RequiredKeys<T> = {
	[K in keyof T]-?: undefined extends T[K] ? never : K;
}[keyof T];

/**
 * Resolves to A when X and Y are identical types (including modifiers), otherwise B.
 * The function-signature comparison is the only relation TypeScript checks invariantly,
 * which is what makes it able to see the `readonly` modifier that assignability ignores.
 * @internal
 */
export type IfEquals<X, Y, A, B> = (<V>() => V extends X ? 1 : 2) extends <V>() => V extends Y ? 1 : 2 ? A : B;

/**
 * Built-in object types a required-field path stops at.
 *
 * `Path` / `ClassPath` follow object-typed properties to offer nested paths. Following these
 * would offer their members instead (`"createdAt.getTime"`, `"lookup.size"`), which are never
 * fields of the object being built.
 *
 * The test is by assignability, so only types a data type cannot be mistaken for are listed.
 * `Error` is left out on purpose: `{ name: string; message: string }` is assignable to it, and
 * that describes plenty of ordinary data. `ArrayBufferView` is left out for the same reason
 * (`buffer`, `byteLength`, `byteOffset`); see {@link TypedArrayLike}.
 * @internal
 */
export type PathLeaf =
	| Date
	| RegExp
	| ReadonlyMap<unknown, unknown>
	| ReadonlySet<unknown>
	| WeakMap<object, unknown>
	| WeakSet<object>
	| Promise<unknown>
	| ArrayBuffer
	| DataView
	| TypedArrayLike
	| ((...args: never[]) => unknown);

/**
 * What a required-field path walks into from a value: a read-only array or tuple by its
 * elements only (`"lines.0"`, `"lines.0.sku"`, `"pair.1"`), any other object as it is. Walked
 * into as an object, a read-only array offered its methods and `length` (`"lines.map"`), which
 * are never fields of the object being built.
 * @internal
 */
export type PathStep<V> = V extends ReadonlyArray<unknown> ? ElementsOf<V> : V;

/**
 * The elements of a read-only array or tuple as an object: an index signature for an array,
 * one key per position for a tuple.
 * @internal
 */
type ElementsOf<A extends ReadonlyArray<unknown>> = number extends A["length"]
	? { readonly [index: number]: A[number] }
	: { readonly [I in keyof A as I extends `${number}` ? I : never]: A[I] };

/**
 * Every typed array, described by what they have in common rather than by name. The newer
 * ones (`BigInt64Array`, `Float16Array`) do not exist in every `lib` a consumer compiles
 * with, so they cannot be named here. `ArrayBufferView` alone is too little, because
 * ordinary data with `buffer`, `byteLength` and `byteOffset` fields would match it, and so
 * would data that adds `BYTES_PER_ELEMENT` and `length`; the typed-array methods
 * `subarray` and `copyWithin` are what data does not have.
 * @internal
 */
export type TypedArrayLike = ArrayBufferView & {
	readonly BYTES_PER_ELEMENT: number;
	readonly length: number;
	subarray(begin?: number, end?: number): unknown;
	copyWithin(target: number, start: number, end?: number): unknown;
};

/**
 * Whether V is, exactly, one of the types in the tuple Seen.
 *
 * `Path` / `ClassPath` keep the types on the path they are walking in Seen, and stop when one
 * comes round again: a self-referencing type (`parent?: Category`) would otherwise recurse
 * without end. The comparison is exact rather than by assignability, so an unrelated nested
 * type that merely happens to be assignable to an ancestor is still followed.
 * @internal
 */
export type IsTypeInList<V, Seen extends unknown[]> = Seen extends [infer Head, ...infer Rest]
	? IfEquals<V, Head, true, IsTypeInList<V, Rest>>
	: false;

/**
 * How many levels deep `Path` / `ClassPath` follow nested objects. A safety net next to
 * {@link IsTypeInList}, for generic types that produce a new type at every level.
 * @internal
 */
export type MaxPathDepth = 12;

/**
 * Helper type to extract the writable (non-`readonly`) keys of a type.
 *
 * A getter-only class accessor surfaces as a `readonly` property, so this is also the only
 * compile-time signal that a class member cannot be assigned at runtime.
 *
 * @template T - The type to extract writable keys from
 */
export type WritableKeys<T> = {
	[K in keyof T]-?: IfEquals<{ [Q in K]: T[K] }, { -readonly [Q in K]: T[K] }, K, never>;
}[keyof T];

/**
 * An exhaustive map of the required keys of T, used as an alternative to a hand-written
 * array of required-field paths.
 *
 * The array form (`["id", "name"]`) is checked for validity but not for completeness:
 * `build()` compile-gates on every required key of T, while runtime validation only checks
 * the paths you listed, so adding a required property to T silently leaves runtime
 * validation behind. This record form must name every required key, so the same change
 * becomes a compile error at the builder.
 *
 * Full derivation from T alone is impossible - types are erased before runtime, so the
 * key list has to exist as a value somewhere. This is the closest the compiler can enforce.
 *
 * A required property whose type allows `null` (`middleName: string | null`) may be left out.
 * A listed field counts `null` as missing at runtime, so being forced to list such a property
 * made its legitimate `null` value impossible to build. List it anyway to reject `null`.
 *
 * A required property that no setter can set may be left out too: on a class builder, a
 * `readonly` field or a getter. The build gate does not demand those either. List a `readonly`
 * field to have the runtime check require it, for instance when the class or the seed supplies it.
 *
 * @template T - The type being built
 * @template Settable - The properties a setter can set: `T` itself for an object builder,
 * `WritableDataProperties<T>` for a class builder. Defaults to `T`.
 *
 * @example
 * ```typescript
 * // Adding `email: string` to User makes this line fail to compile.
 * builder.setRequiredFields({ id: true, name: true });
 * ```
 */
// Mapped over the keys of the two-part shape so the result is one plain object type
// (`{ id: true; middleName?: true }`) rather than an intersection, in hovers and in errors.
export type RequiredFieldsRecord<T, Settable = T> = {
	[K in keyof RequiredFieldsShape<T, Settable>]: RequiredFieldsShape<T, Settable>[K];
};

/**
 * The two halves of {@link RequiredFieldsRecord}: required keys that must be listed, and
 * required keys whose type allows `null`, which may be. An entry that may be left out may also
 * be `undefined`, which counts as leaving it out, also under `exactOptionalPropertyTypes`.
 * @internal
 */
type RequiredFieldsShape<T, Settable> = {
	[K in RequiredKeys<T> as MustBeListed<T, Settable, K> extends true ? K : never]: true;
} & {
	[K in RequiredKeys<T> as MustBeListed<T, Settable, K> extends true ? never : K]?: true | undefined;
};

/**
 * Whether {@link RequiredFieldsRecord} must list key K: a required key a setter can set, whose
 * type does not allow `null`.
 * @internal
 */
type MustBeListed<T, Settable, K extends keyof T> = null extends T[K] ? false : K extends keyof Settable ? true : false;

/**
 * Converts a union type into an intersection of its members, by putting the union in
 * contravariant position (as a function parameter) and inferring a single parameter type
 * from the resulting union of function types - which collapses to an intersection.
 *
 * Used to build a branded type that matches what chaining single-key builder steps actually
 * produces (an intersection of single-key brands), rather than a brand computed from a
 * `Pick` over the whole key union - the two are structurally equivalent for concrete types,
 * but not when compared against an unresolved polymorphic `this`.
 *
 * @internal
 */
export type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void
	? I
	: never;

/**
 * `true` when K is exactly one key, `false` when it is a union of keys. `setProperty` counts
 * its key as set only in the first case: for a union the compiler cannot know which key was set.
 *
 * @internal
 */
export type IsSingleKey<K> = [K] extends [UnionToIntersection<K>] ? true : false;

/**
 * Recursively makes all properties readonly for deep immutability.
 * Handles arrays, objects, and primitive types. Functions are kept as they are.
 *
 * @template T - The type to make deeply readonly
 */
// The function test uses `never[]` parameters: every function is assignable to that, whatever
// its parameters. With `unknown[]` only parameterless functions matched, and the rest fell
// through to the object branch and lost their call signature.
export type DeepReadonly<T> = T extends (infer R)[]
	? DeepReadonlyArray<R>
	: T extends (...args: never[]) => unknown
		? T
		: T extends object
			? DeepReadonlyObject<T>
			: T;

/**
 * Helper type for deep readonly arrays
 * @internal
 */
interface DeepReadonlyArray<T> extends ReadonlyArray<DeepReadonly<T>> {}

/**
 * Helper type for deep readonly objects
 * @internal
 */
type DeepReadonlyObject<T> = {
	readonly [P in keyof T]: DeepReadonly<T[P]>;
};
