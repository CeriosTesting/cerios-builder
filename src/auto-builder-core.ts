/**
 * Shared runtime and type primitives for the auto-setter builder factories
 * (`CeriosAutoBuilder` and `CeriosClassAutoBuilder`).
 *
 * @internal
 */

import { CeriosBuilderError } from "./builder-error";
import { VISIBLE_VALUES, isBuilder } from "./builder-registry";
import type { BuilderWithProperty } from "./cerios-builder";
import type {
	DeepReadonly,
	DemandedKeys,
	MissingRequiredProperties,
	NoRemovedRequiredProperties,
	OptionalKeys,
	RemovedKeysOf,
	RemovedRequiredProperties,
	RequiredFieldsRecord,
	RequiredKeys,
	UnionToIntersection,
} from "./types";

/**
 * Names that are real methods/fields on the builder and therefore cannot be used
 * as bare property setters. A property whose name collides with one of these gets
 * a `${name}Prop` setter instead (e.g. a property named `build` -> `buildProp`),
 * while the real method keeps its name.
 *
 * @internal
 */
export const RESERVED_BUILDER_NAMES = [
	// Public build variants.
	"build",
	"buildWithoutRuntimeValidation",
	"buildWithoutCompileTimeValidation",
	"buildUnsafe",
	"buildPartial",
	"buildFrozen",
	"buildDeepFrozen",
	"buildSealed",
	"buildDeepSealed",
	// Public configuration and state helpers.
	"clone",
	"addValidator",
	// Class builders only. Reserved for both, like the internal helpers below.
	"addInstanceValidator",
	"setRequiredFields",
	"removeOptionalProperty",
	"removeRequiredProperty",
	"clearOptionalProperties",
	// The method every generated setter calls; public since 2.0.
	"setProperty",
	// No internal names: a builder's state lives outside it (`builder-state.ts`) and its
	// helpers are module functions, so nothing internal is reachable on a builder at runtime.
	// `Object.prototype`, reachable through the prototype chain on every instance.
	"constructor",
	"hasOwnProperty",
	"isPrototypeOf",
	"propertyIsEnumerable",
	"toLocaleString",
	"toString",
	"valueOf",
	// `__proto__` is deliberately NOT reserved. Reserving it generated a `__proto__Prop`
	// setter that mapped straight back to the `__proto__` key, which re-parented the built
	// object. It is rejected outright by `assertSafeKey` instead, and the proxy's
	// `prop in target` fallback still keeps the real accessor reachable.
	"__defineGetter__",
	"__defineSetter__",
	"__lookupGetter__",
	"__lookupSetter__",
	// Not real members: intercepted by the proxy so `await builder` resolves with the
	// builder and `JSON.stringify(builder)` throws instead of serialising the builder.
	"then",
	"toJSON",
	// Not a real member either. Vitest, Jest, Playwright and Jasmine treat any value whose
	// `asymmetricMatch` is a function as an asymmetric matcher (`expect.anything()`) and call
	// it to decide equality. A generated setter there returned a new builder, which is truthy,
	// so a builder passed to a matcher by mistake matched every value. The proxy answers with
	// `matchesOnlyAnEqualBuilder` instead.
	"asymmetricMatch",
] as const;

/**
 * Union of the reserved builder member names.
 * @internal
 */
export type ReservedBuilderName = (typeof RESERVED_BUILDER_NAMES)[number];

/**
 * The property keys that get a setter under their own name: string keys that are neither a
 * reserved builder member nor a literal `${Reserved}Prop` (excluded so the suffix scheme
 * stays unambiguous), and every numeric key. Reserved keys get a `Prop`-suffixed setter via
 * {@link ReservedSetterName}.
 *
 * Numeric keys (`{ 0: string }`, a numeric enum member used as a key) can never collide with a
 * builder member. They used to be dropped here while the build gate still demanded them,
 * which left such a type without any way to satisfy the gate through setters. Symbol keys
 * get no setter: the proxy forwards symbols to the builder itself.
 *
 * Used as the `as` clause of a mapped type over `keyof T`. Because it only ever maps a key to
 * itself or to `never`, TypeScript treats the mapped type as *filtering* and links each
 * setter to the property it was generated from: Ctrl+Click on a setter opens the property's
 * declaration, and hovering it shows the property's JSDoc.
 *
 * @internal
 */
export type DirectSetterKey<K> = K extends string
	? K extends ReservedBuilderName | `${ReservedBuilderName}Prop`
		? never
		: K
	: K extends number
		? K
		: never;

/**
 * The `Prop`-suffixed setter name for a property key that collides with a builder member
 * (a property named `build` is set with `buildProp`); `never` for every other key.
 *
 * Kept apart from {@link DirectSetterKey}: renaming a key makes the mapped type a
 * *remapping* one, which loses the link to the property declaration. Splitting the two
 * keeps that loss confined to the rare reserved-name properties.
 *
 * @internal
 */
export type ReservedSetterName<K> = K extends ReservedBuilderName ? `${K}Prop` : never;

/**
 * T itself, but opaque while T is generic, for use as `keyof NonDistributive<T>` in the
 * setter maps.
 *
 * A mapped type over `keyof T` distributes over a union T, which would turn the setters of
 * `CeriosAutoBuilder<A | B>()` into a union of two setter maps - not a valid base class.
 * `keyof (T & {})` does not help: TypeScript simplifies it straight back to `keyof T`. A
 * deferred conditional is not simplified, so the mapping no longer distributes, while the
 * `keyof X` form still links every setter to the property declaration it came from.
 *
 * @internal
 */
export type NonDistributive<T> = [T] extends [unknown] ? T : never;

const RESERVED_SET: ReadonlySet<string> = new Set(RESERVED_BUILDER_NAMES);

/**
 * Resolves an auto-setter method name back to the property key it sets.
 * `buildProp` -> `build` (reserved); everything else is identity.
 * @internal
 */
function setterNameToKey(name: string): string {
	if (name.endsWith("Prop")) {
		const base = name.slice(0, -4);
		if (RESERVED_SET.has(base)) {
			return base;
		}
	}
	return name;
}

/**
 * The name of the method a class implements to tell a builder how to copy its instances.
 *
 * A builder deep-copies every value it holds, so builders, the values they were given and the
 * objects they build never share state. A class instance is copied by creating an object with
 * the same prototype and copying its fields. That cannot work for a class that keeps state in
 * `#private` fields (or in a closure, or a `WeakMap`): the copy has no such state and its
 * methods throw. The builder cannot detect this, so the class says how to copy it instead.
 *
 * When a value has a method under this symbol, the builder calls it and uses the result
 * wherever it would otherwise copy the value: setter values, seed data, `from()`, `clone()`,
 * `buildPartial()` and every build variant.
 *
 * Return a new, independent instance. An immutable class can return `this` to be shared
 * instead of copied.
 *
 * @example
 * ```typescript
 * import { builderClone } from "@cerios/cerios-builder";
 *
 * class Money {
 *   #cents: number;
 *   constructor(cents: number) { this.#cents = cents; }
 *   get cents(): number { return this.#cents; }
 *
 *   [builderClone](): Money {
 *     return new Money(this.#cents);
 *   }
 * }
 * ```
 */
// `Symbol.for`, not `Symbol()`: the package ships a CommonJS and an ES module build, and a
// project can end up loading both. A registered symbol is the same value in each copy, so a
// class written against one is still recognised by a builder from the other.
export const builderClone: unique symbol = Symbol.for("@cerios/cerios-builder.builderClone");

/**
 * Deep clone helper for seeding builders from existing objects/instances, and for `clone()`.
 *
 * The single implementation for both base builders and both auto builders. It is
 * cycle-safe, and preserves the built-in types a plain key-walk destroys: `new Date(0)`
 * used to clone to `{}`, and self-referencing data threw a `RangeError`.
 *
 * The prototype is preserved, so a nested class instance stays an instance of its class.
 * Flattening it to a plain object loses every method on it, which matters as soon as a
 * nested builder contributes a real instance to the parent's state.
 *
 * A builder is not copied: it is kept as it is. A builder among the values is a forgotten
 * `.build()`, and a copy of one was a bare object without the builder's values, so the values
 * were lost and `JSON.stringify` printed `{}` instead of failing. A builder never changes
 * either, so sharing one is safe.
 *
 * @param obj - The value to clone
 * @param seen - Cycle-tracking map; callers do not pass this
 * @internal
 */
export function deepClone<V>(obj: V, visited?: WeakMap<object, unknown>): V {
	if (obj === null || typeof obj !== "object" || isBuilder(obj)) {
		return obj;
	}
	// Created only now: most values handed to a setter are primitives and never need it.
	const seen = visited ?? new WeakMap<object, unknown>();

	const existing = seen.get(obj);
	if (existing !== undefined) {
		return existing as V;
	}
	return copyObject(obj, seen, true) as V;
}

/**
 * The object half of `deepClone`.
 *
 * @param askOwnMethod - Whether the value's {@link builderClone} method is used. Only
 * `deepCloneState` passes `false`, for a root whose method returned the root itself.
 * @internal
 */
function copyObject(obj: object, seen: WeakMap<object, unknown>, askOwnMethod: boolean): object {
	// First, so a class's own copy method also wins when the class extends a built-in.
	const whole = cloneWithoutWalking(obj, seen, askOwnMethod);
	if (whole !== null) {
		seen.set(obj, whole.copy);
		return whole.copy;
	}

	if (Array.isArray(obj)) {
		return cloneArray(obj, seen);
	}
	if (obj instanceof Map) {
		const cloned = new Map<unknown, unknown>();
		seen.set(obj, cloned);
		for (const [key, value] of obj) {
			cloned.set(deepClone(key, seen), deepClone(value, seen));
		}
		return asSubclassOf(cloned, obj, seen);
	}
	if (obj instanceof Set) {
		const cloned = new Set<unknown>();
		seen.set(obj, cloned);
		for (const value of obj) {
			cloned.add(deepClone(value, seen));
		}
		return asSubclassOf(cloned, obj, seen);
	}

	return cloneObject(obj, seen);
}

/**
 * Copies the state a builder holds, or is seeded with: the object whose properties are the
 * values being built.
 *
 * Like `deepClone`, with one difference for the object itself. A class may say how its
 * instances are copied (see {@link builderClone}), and may hand back the instance itself.
 * That is right for a value inside the state, but the state has to be the builder's own
 * object: `Builder.from(instance)` would otherwise build from, and deep-freeze through, the
 * caller's instance. So when the method returns the instance itself, the instance is copied
 * the way it would be without the method. A copy the method makes is used as it is: it is
 * the only way to copy a class that keeps its state in `#private` fields.
 *
 * @internal
 */
export function deepCloneState<V>(state: V): V {
	if (state === null || typeof state !== "object") {
		return state;
	}
	const own = cloneWithOwnMethod(state);
	if (own !== null && own !== state) {
		return own as V;
	}
	return copyObject(state, new WeakMap(), false) as V;
}

/**
 * Finishes the copy of a value whose class extends a built-in.
 *
 * The built-in branches of `deepClone` produce the plain built-in: `[]`, `new Map()`,
 * `new Date(...)`. For a value of a class that extends one (`class Stack extends Array`) the
 * copy is given that class, and the fields the class added to the instance. Without the
 * class its own methods are gone while the type still promises them; without the fields a
 * method that uses one throws. The constructor is not called, which is how a class instance
 * is copied as well - so the copy is filled before it becomes the subclass, and an
 * overridden `set()` or `add()` never runs on a half-made object.
 *
 * A plain built-in is returned as it is.
 *
 * @internal
 */
function asSubclassOf<C extends object>(copy: C, source: object, seen: WeakMap<object, unknown>): C {
	const prototype = Object.getPrototypeOf(source) as object | null;
	if (Object.getPrototypeOf(copy) === prototype) {
		return copy;
	}
	Object.setPrototypeOf(copy, prototype);
	for (const key of ownEnumerableKeys(source)) {
		// Array items are own properties too, and are already there.
		if (!Object.prototype.hasOwnProperty.call(copy, key)) {
			Object.defineProperty(copy, key, {
				value: deepClone((source as Record<PropertyKey, unknown>)[key], seen),
				writable: true,
				enumerable: true,
				configurable: true,
			});
		}
	}
	return copy;
}

/**
 * The array half of `deepClone`: same class, same length, a deep copy of every item, and a
 * hole where the source has one. `for...of` would read each hole as `undefined` and turn it
 * into an entry of its own.
 * @internal
 */
function cloneArray(obj: unknown[], seen: WeakMap<object, unknown>): unknown[] {
	const cloned: unknown[] = [];
	seen.set(obj, cloned);
	for (let index = 0; index < obj.length; index++) {
		if (index in obj) {
			cloned[index] = deepClone(obj[index], seen);
		}
	}
	// Holes at the end are not reached by the assignments above.
	if (cloned.length !== obj.length) {
		cloned.length = obj.length;
	}
	return asSubclassOf(cloned, obj, seen);
}

/**
 * The plain-object and class-instance half of `deepClone`: a fresh object with the same
 * prototype and a deep copy of every own enumerable property.
 * @internal
 */
function cloneObject(obj: object, seen: WeakMap<object, unknown>): object {
	const cloned = Object.create(Object.getPrototypeOf(obj) as object | null) as Record<PropertyKey, unknown>;
	seen.set(obj, cloned);
	// An Error keeps `message`, `stack` and `cause` as non-enumerable own properties, so
	// the enumerable-only walk would return an Error with an empty message. Only an Error
	// pays for the per-key enumerability lookup; every other object's keys are enumerable
	// by construction.
	const isError = obj instanceof Error;
	const keys = isError
		? Reflect.ownKeys(obj).filter((key) => typeof key === "string" || isEnumerableKey(obj, key))
		: ownEnumerableKeys(obj);
	for (const key of keys) {
		// defineProperty, not assignment: an own key literally named `__proto__` (which
		// JSON.parse produces) would otherwise hit Object.prototype's setter and vanish.
		Object.defineProperty(cloned, key, {
			value: deepClone((obj as Record<PropertyKey, unknown>)[key], seen),
			writable: true,
			enumerable: !isError || isEnumerableKey(obj, key),
			configurable: true,
		});
	}
	return cloned;
}

/**
 * Whether the object's own property under this key is enumerable.
 * @internal
 */
function isEnumerableKey(obj: object, key: PropertyKey): boolean {
	return Object.prototype.propertyIsEnumerable.call(obj, key);
}

/**
 * The object's own enumerable keys, string and symbol alike - the keys object spread and
 * `Object.assign` copy.
 *
 * `Object.keys` leaves symbols out, which is why a symbol-keyed value used to be dropped by
 * every copy the builders make: seed data, `from()`, `clone()` and each build.
 *
 * @internal
 */
export function ownEnumerableKeys(obj: object): Array<string | symbol> {
	// `Object.keys` is the engine's fast path, and nearly every object has no symbol keys at
	// all, so the per-key enumerability lookup is only paid for symbols. The order is the one
	// `Reflect.ownKeys` gives: strings first, then symbols.
	const keys: Array<string | symbol> = Object.keys(obj);
	const symbols = Object.getOwnPropertySymbols(obj);
	if (symbols.length === 0) {
		return keys;
	}
	for (const symbol of symbols) {
		if (isEnumerableKey(obj, symbol)) {
			keys.push(symbol);
		}
	}
	return keys;
}

/**
 * `%TypedArray%.prototype.slice`, shared by every typed array. Called on the value itself it
 * returns a copy of the same kind with its own buffer - a `Buffer` stays a `Buffer`.
 * @internal
 */
// oxlint-disable-next-line typescript/unbound-method -- only ever invoked through `.call(value)`
const sliceTypedArray = (Object.getPrototypeOf(Uint8Array.prototype) as Uint8Array).slice;

/**
 * Global classes whose instances cannot be copied: their state lives in internal slots that
 * no property walk can reach, and they offer no way to construct an equal copy. Looked up by
 * name at call time, so a runtime that lacks one (`Blob` outside a browser or modern Node,
 * `WeakRef` before ES2021) is simply skipped, and no type is required from the consumer's
 * `lib`.
 * @internal
 */
const UNCOPYABLE_GLOBALS: ReadonlyArray<string> = [
	"Promise",
	"WeakMap",
	"WeakSet",
	"WeakRef",
	"SharedArrayBuffer",
	"Blob",
	"FormData",
	"Headers",
	"Request",
	"Response",
	"AbortController",
	"AbortSignal",
	"ReadableStream",
	"WritableStream",
];

/**
 * Prototypes of classes already found to be none of the built-ins {@link cloneBuiltIn}
 * handles, so their instances are copied property by property without asking again. Weak, so
 * a class that goes away is not kept alive by it.
 * @internal
 */
const WALKABLE_PROTOTYPES = new WeakMap<object, ReadonlyArray<object>>();

/**
 * Whether the value is an instance of the global class with that name, when the runtime
 * has one.
 * @internal
 */
function isInstanceOfGlobal(obj: object, name: string): boolean {
	const ctor = (globalThis as Record<string, unknown>)[name];
	return typeof ctor === "function" && obj instanceof ctor;
}

/**
 * Values the copy hands back as they are instead of copying: the built-ins that cannot be
 * copied, and an object whose `builderClone` method returns itself. The caller still owns
 * such a value, so the deep freeze and deep seal must leave it alone - see
 * {@link isLeftUnhardened}.
 * @internal
 */
const SHARED_VALUES = new WeakSet<object>();

/**
 * Asks the value's class for a copy, through its {@link builderClone} method.
 *
 * - `in` before the read: reading the property straight away runs a Proxy's `get` trap, and a
 *   strict proxy throws on a key it does not know, while a catch-all mock returns a function
 *   for every key. A proxy whose `has` trap throws for a key it does not know is taken to
 *   have no method.
 * - A result that is not an object is ignored, and the value is copied the usual way. A
 *   copy of an object is an object; anything else is a mock answering for a method it does
 *   not have, or a forgotten `return`.
 *
 * @returns The copy, or `null` when the value has no usable method
 * @internal
 */
function cloneWithOwnMethod(obj: object): object | null {
	if (!hasOwnMethodKey(obj)) {
		return null;
	}
	const ownMethod = (obj as { [builderClone]?: unknown })[builderClone];
	if (typeof ownMethod !== "function") {
		return null;
	}
	const copy = (ownMethod as (this: object) => unknown).call(obj);
	if (typeof copy !== "object" || copy === null) {
		return null;
	}
	if (copy === obj) {
		SHARED_VALUES.add(obj);
	}
	return copy;
}

/**
 * Whether the value has a {@link builderClone} key, own or inherited. A Proxy's `has` trap
 * runs here, and one that throws for a key it does not know counts as "no".
 * @internal
 */
function hasOwnMethodKey(obj: object): boolean {
	try {
		return builderClone in obj;
	} catch {
		return false;
	}
}

/**
 * Prototypes of classes already found not to be one of the built-ins that cannot be copied,
 * so the deep freeze and deep seal do not run that series of checks for every instance. Kept
 * apart from {@link WALKABLE_PROTOTYPES}: a `Date` belongs here, and not there.
 * @internal
 */
const HARDENABLE_PROTOTYPES = new WeakMap<object, ReadonlyArray<object>>();

/**
 * Whether the deep freeze and deep seal skip this value, contents included.
 *
 * - A typed array or `DataView`: the engine refuses to freeze or seal one.
 * - A value the copy shares with the caller (see {@link SHARED_VALUES}). Freezing it would
 *   freeze the caller's own object, and with it every other object built from the same value.
 * - A built-in that cannot be copied, wherever it came from - a class may create its own
 *   `AbortController`. These keep their state in own properties on some runtimes, so a frozen
 *   one stops working (`controller.abort()` throws when its `AbortSignal` is frozen).
 * - A builder (a forgotten `.build()`, kept by the copy as it is). Freezing it would freeze a
 *   builder the caller still holds.
 *
 * @internal
 */
function isLeftUnhardened(obj: object): boolean {
	if (ArrayBuffer.isView(obj) || SHARED_VALUES.has(obj) || isBuilder(obj)) {
		return true;
	}
	const prototype = Object.getPrototypeOf(obj) as object | null;
	if (prototype === null || isOrdinaryPrototype(prototype) || isRemembered(HARDENABLE_PROTOTYPES, prototype)) {
		return false;
	}
	if (UNCOPYABLE_GLOBALS.some((name) => isInstanceOfGlobal(obj, name))) {
		return true;
	}
	// The answer depends on the prototype chain only, so it holds for the whole class.
	remember(HARDENABLE_PROTOTYPES, prototype);
	return false;
}

/**
 * Whether the prototype belongs to a plain object, a plain array, or a class already found
 * to be none of the built-ins {@link cloneBuiltIn} handles. Such a value is copied, frozen
 * and sealed property by property, so the built-in checks (some twenty `instanceof` tests)
 * stay off the objects that make up almost all builder data. An object from another realm
 * has a different `Object.prototype` and simply takes the full path.
 * @internal
 */
function isOrdinaryPrototype(prototype: object): boolean {
	return (
		prototype === Object.prototype || prototype === Array.prototype || isRemembered(WALKABLE_PROTOTYPES, prototype)
	);
}

/**
 * Remembers an answer about a class, together with the prototypes it extends at this moment.
 * @internal
 */
function remember(remembered: WeakMap<object, ReadonlyArray<object>>, prototype: object): void {
	const ancestors: object[] = [];
	for (let ancestor = Object.getPrototypeOf(prototype) as object | null; ancestor !== null;) {
		ancestors.push(ancestor);
		ancestor = Object.getPrototypeOf(ancestor) as object | null;
	}
	remembered.set(prototype, ancestors);
}

/**
 * Whether the prototype was remembered, and still extends what it extended then. A class's
 * place in a prototype chain decides which built-in its instances are, and that chain can be
 * changed after the fact, at any level (`Object.setPrototypeOf(Base.prototype,
 * Date.prototype)` turns every subclass of `Base` into a `Date` subclass). A remembered
 * answer is only used while every prototype above the class is the same.
 * @internal
 */
function isRemembered(remembered: WeakMap<object, ReadonlyArray<object>>, prototype: object): boolean {
	const ancestors = remembered.get(prototype);
	if (ancestors === undefined) {
		return false;
	}
	let current = Object.getPrototypeOf(prototype) as object | null;
	for (const ancestor of ancestors) {
		if (current !== ancestor) {
			return false;
		}
		current = Object.getPrototypeOf(current) as object | null;
	}
	return current === null;
}

/**
 * Copies a value that must not be copied property by property: one whose class says how to
 * copy it (see {@link builderClone}), or a built-in that keeps its data in internal slots.
 *
 * The class's own method is asked first, so it also wins for a subclass of a built-in.
 *
 * @returns The copy wrapped in an object, or `null` when the value is to be walked as usual.
 * @internal
 */
function cloneWithoutWalking(
	obj: object,
	seen: WeakMap<object, unknown>,
	askOwnMethod: boolean,
): { copy: object } | null {
	const own = askOwnMethod ? cloneWithOwnMethod(obj) : null;
	if (own !== null) {
		return { copy: own };
	}
	// Before the remembered-class shortcut: this asks the value itself, through its internal
	// slots, and a prototype says nothing about those. An object that only has a typed
	// array's prototype (a stub) is not a typed array, and must not decide how real ones are
	// copied.
	if (ArrayBuffer.isView(obj)) {
		const view = cloneView(obj);
		// Before the fields are copied: one of them may lead back to the view itself.
		seen.set(obj, view);
		// A typed array is copied through its own class (`slice`); a DataView is not.
		return { copy: obj instanceof DataView ? asSubclassOf(view, obj, seen) : withFieldsOf(view, obj, seen) };
	}
	const prototype = Object.getPrototypeOf(obj) as object | null;
	if (prototype === null || isOrdinaryPrototype(prototype)) {
		return null;
	}
	const builtIn = cloneBuiltIn(obj);
	if (builtIn === null) {
		// None of the checks matched, and each looks at the prototype chain only, so the
		// answer holds for every instance of this class. Remembering it keeps a list of a
		// thousand `Order` instances from running the whole series a thousand times.
		remember(WALKABLE_PROTOTYPES, prototype);
		return null;
	}
	if (builtIn !== obj) {
		seen.set(obj, builtIn);
		// An ArrayBuffer is copied through its own class (`slice`), like a typed array.
		if (obj instanceof ArrayBuffer) {
			withFieldsOf(builtIn, obj, seen);
		} else {
			asSubclassOf(builtIn, obj, seen);
		}
	}
	return { copy: builtIn };
}

/**
 * The getter behind every typed array's `length`, read from the shared prototype so that a
 * subclass overriding `length` cannot change how many items the copy skips.
 * @internal
 */
// oxlint-disable-next-line typescript/unbound-method -- only ever invoked through `.call(value)`
const typedArrayLength = Object.getOwnPropertyDescriptor(
	Object.getPrototypeOf(Uint8Array.prototype) as object,
	"length",
)?.get as (this: ArrayBufferView) => number;

/**
 * Finishes the copy of a typed array or `ArrayBuffer` that was made through the value's own
 * class.
 *
 * JavaScript copies binary data that way: `slice()` calls the subclass's constructor, so the
 * copy already has the class, its methods and its `#private` fields, but its field
 * initializers have just run again. The source's own fields are copied over them, the way
 * {@link asSubclassOf} gives them to the other built-in subclasses. A property the
 * constructor made non-configurable is left as the constructor made it.
 *
 * A typed array lists every item as an own key. A plain typed array and a `Buffer` have no
 * fields of their own, so they are returned before their keys are listed: for a million items
 * that listing takes some fifty times as long as the copy itself.
 *
 * @internal
 */
function withFieldsOf<C extends object>(copy: C, source: object, seen: WeakMap<object, unknown>): C {
	const prototype = Object.getPrototypeOf(source) as object | null;
	if (Object.getPrototypeOf(copy) !== prototype) {
		// A class whose `Symbol.species` hands the copy to another class.
		return asSubclassOf(copy, source, seen);
	}
	const isView = ArrayBuffer.isView(source);
	if (isView && prototype !== null && isPlainTypedArrayPrototype(prototype)) {
		return copy;
	}
	const keys = ownEnumerableKeys(source);
	// The items come first, in order, and are already in the copy.
	const firstField = isView ? typedArrayLength.call(source) : 0;
	for (let index = firstField; index < keys.length; index++) {
		const key = keys[index];
		const existing = Object.getOwnPropertyDescriptor(copy, key);
		if (existing !== undefined && existing.configurable !== true) {
			continue;
		}
		Object.defineProperty(copy, key, {
			value: deepClone((source as Record<PropertyKey, unknown>)[key], seen),
			writable: true,
			enumerable: true,
			configurable: true,
		});
	}
	return copy;
}

/**
 * Whether the prototype is that of a typed array JavaScript itself defines (`Uint8Array`,
 * `Float64Array`, ... from any realm, each of which carries its own `BYTES_PER_ELEMENT`) or
 * of `Buffer`, rather than of a class that extends one.
 * @internal
 */
function isPlainTypedArrayPrototype(prototype: object): boolean {
	if (Object.prototype.hasOwnProperty.call(prototype, "BYTES_PER_ELEMENT")) {
		return true;
	}
	const buffer = (globalThis as Record<string, unknown>)["Buffer"];
	return typeof buffer === "function" && prototype === (buffer as { prototype: unknown }).prototype;
}

/**
 * Copies a typed array (of its own kind, with its own buffer - a `Buffer` stays a `Buffer`)
 * or a `DataView`.
 * @internal
 */
function cloneView(obj: ArrayBufferView): object {
	if (obj instanceof DataView) {
		return new DataView(obj.buffer.slice(obj.byteOffset, obj.byteOffset + obj.byteLength));
	}
	return sliceTypedArray.call(obj);
}

/**
 * The built-in half of `deepClone`, for the values a property walk cannot reproduce.
 *
 * Walking the keys of one of these onto a fresh object with the right prototype gives
 * something that passes `instanceof` and throws as soon as it is used
 * (`TypeError: ... called on incompatible receiver`), because the data never lived in
 * properties.
 *
 * - Binary data (`ArrayBuffer`, `DataView`, every typed array including `Buffer`), `URL` and
 *   `URLSearchParams` are copied.
 * - Values that cannot be copied are returned as they are, so the builder and the built
 *   object share them: see {@link UNCOPYABLE_GLOBALS}.
 *
 * @returns The copy (or the value itself when it cannot be copied), or `null` if the value
 * is not one of these built-ins
 * @internal
 */
function cloneBuiltIn(obj: object): object | null {
	if (obj instanceof Date) {
		return new Date(obj.getTime());
	}
	if (obj instanceof RegExp) {
		return new RegExp(obj.source, obj.flags);
	}
	if (obj instanceof ArrayBuffer) {
		return obj.slice(0);
	}
	if (isInstanceOfGlobal(obj, "URL")) {
		return new URL((obj as URL).href);
	}
	if (isInstanceOfGlobal(obj, "URLSearchParams")) {
		return new URLSearchParams((obj as URLSearchParams).toString());
	}
	if (UNCOPYABLE_GLOBALS.some((name) => isInstanceOfGlobal(obj, name))) {
		SHARED_VALUES.add(obj);
		return obj;
	}
	return null;
}

/**
 * Structural equality over the same value shapes `deepClone` reproduces.
 *
 * Used by the class builder to tell a field initializer's untouched default apart from a
 * value the target constructor derived from the incoming data - the two are distinguishable
 * only by comparing against a no-data probe instance, and the probe's nested objects are
 * never reference-equal to the built instance's.
 *
 * Prototypes must match, so a class instance never compares equal to a plain object with
 * the same keys. `Object.is` handles `NaN` and `-0` so a `NaN` default is not mistaken for
 * a constructor-derived value. The `seen` map pairs each visited left-hand object with its
 * right-hand counterpart, which makes cyclic structures terminate.
 *
 * @param a - Left-hand value
 * @param b - Right-hand value
 * @param seen - Cycle-tracking map; callers do not pass this
 * @internal
 */
export function deepEquals(a: unknown, b: unknown, seen: WeakMap<object, unknown> = new WeakMap()): boolean {
	if (Object.is(a, b)) {
		return true;
	}
	if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
		return false;
	}
	if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) {
		return false;
	}

	const pairedWith = seen.get(a);
	if (pairedWith !== undefined) {
		return pairedWith === b;
	}
	seen.set(a, b);

	const builtIn = deepEqualsBuiltIn(a, b, seen);
	if (builtIn !== null) {
		return builtIn;
	}

	const keys = ownEnumerableKeys(a);
	if (keys.length !== ownEnumerableKeys(b).length) {
		return false;
	}
	// An own-and-enumerable check, not just a value comparison: `{ a: undefined }` and
	// `{ b: undefined }` have equal key counts and both read back `undefined` for either key.
	return keys.every(
		(key) =>
			isEnumerableKey(b, key) &&
			deepEquals((a as Record<PropertyKey, unknown>)[key], (b as Record<PropertyKey, unknown>)[key], seen),
	);
}

/**
 * The built-in half of `deepEquals`, split out to keep either function readable.
 *
 * Callers have already established that `a` and `b` are non-null objects sharing a
 * prototype, so testing `a` alone identifies the shape of both.
 *
 * @returns The comparison result, or `null` if neither value is a recognised built-in
 * @internal
 */
function deepEqualsBuiltIn(a: object, b: object, seen: WeakMap<object, unknown>): boolean | null {
	if (a instanceof Date) {
		return Object.is(a.getTime(), (b as Date).getTime());
	}
	if (a instanceof RegExp) {
		return a.source === (b as RegExp).source && a.flags === (b as RegExp).flags;
	}
	if (Array.isArray(a)) {
		const other = b as unknown[];
		return a.length === other.length && a.every((item, index) => deepEquals(item, other[index], seen));
	}
	if (a instanceof Map) {
		const other = b as Map<unknown, unknown>;
		// Keys are matched by identity, not structurally: `Map` lookup itself is
		// identity-based, so two structurally equal object keys are already distinct entries.
		return (
			a.size === other.size && [...a].every(([key, value]) => other.has(key) && deepEquals(value, other.get(key), seen))
		);
	}
	if (a instanceof Set) {
		const other = b as Set<unknown>;
		return a.size === other.size && [...a].every((value) => other.has(value));
	}
	return null;
}

/**
 * Recursively freezes or seals a value and everything reachable from it.
 *
 * One implementation for both operations and both builders. The `seen` set makes it
 * cycle-safe - `buildDeepFrozen()` on self-referencing data previously threw a
 * `RangeError`. Functions are not traversed: walking into a function would freeze its
 * `prototype`, which may be an object the caller does not own.
 *
 * The keys and values of a `Map` and the values of a `Set` are traversed too. They are not
 * properties, so the property walk alone left every object stored in one fully mutable. The
 * collection itself can only be frozen as an object: `map.set()` and `set.add()` keep working
 * on a frozen `Map` or `Set`, because their entries live in internal slots that
 * `Object.freeze` does not cover.
 *
 * Typed arrays and `DataView`s are left as they are: JavaScript refuses to freeze or seal a
 * view that has elements (`TypeError: Cannot freeze array buffer views with elements`).
 *
 * @internal
 */
export function deepHarden<V>(obj: V, mode: "freeze" | "seal", seen: WeakSet<object> = new WeakSet()): V {
	if (obj === null || typeof obj !== "object" || seen.has(obj) || isLeftUnhardened(obj)) {
		return obj;
	}
	seen.add(obj);

	if (obj instanceof Map) {
		for (const [key, value] of obj) {
			deepHarden(key, mode, seen);
			deepHarden(value, mode, seen);
		}
	} else if (obj instanceof Set) {
		for (const value of obj) {
			deepHarden(value, mode, seen);
		}
	}

	hardenOwnValues(obj, mode, seen);

	return mode === "freeze" ? Object.freeze(obj) : Object.seal(obj);
}

/**
 * The property half of `deepHarden`: hardens the value of every own string-keyed property,
 * and of every own enumerable symbol-keyed one - a symbol-keyed value is part of what was
 * built. A non-enumerable symbol is left alone: that is how a class or runtime hides its
 * internal bookkeeping, which is not part of the data.
 *
 * A getter is left alone, because reading one could run arbitrary user code.
 * @internal
 */
function hardenOwnValues(obj: object, mode: "freeze" | "seal", seen: WeakSet<object>): void {
	const keys: Array<string | symbol> = Object.getOwnPropertyNames(obj);
	for (const symbol of Object.getOwnPropertySymbols(obj)) {
		if (isEnumerableKey(obj, symbol)) {
			keys.push(symbol);
		}
	}
	for (const key of keys) {
		const descriptor = Object.getOwnPropertyDescriptor(obj, key);
		if (descriptor !== undefined && "value" in descriptor) {
			deepHarden(descriptor.value, mode, seen);
		}
	}
}

/**
 * Builds the copy-on-write successor of an auto builder without invoking any constructor.
 *
 * Copy-on-write cannot call the subclass constructor: users write `constructor(data?)`,
 * which has no way to receive the base class's internal argument shape. But creating a bare
 * object off the prototype and assigning only the internal fields silently discards every
 * other field the subclass declared - and because the discarded name is then absent from
 * the target, the proxy hands back an auto-setter function for it, so `this.cache` reads as
 * a function rather than `undefined`. Carrying the source's own properties over first fixes
 * both halves of that.
 *
 * Subclass fields are carried **shallowly**: forks share the same field references, so a
 * `Map` held in a field is shared between every builder forked from it. That matches how
 * copy-on-write already treats nested data.
 *
 * The builder's own state is not among those properties: it lives outside the builder (see
 * `builder-state.ts`), and the caller registers the copy's state. The source's visible values
 * ({@link VISIBLE_VALUES}) are left out too: registering the copy shows the copy's own.
 *
 * @param source - The builder being forked. This is the Proxy; `Reflect.*` forwards to the
 * target, and copying descriptors preserves getters and non-enumerable fields.
 * @internal
 */
export function createBuilderCopy<S extends object>(source: S): S {
	const copy = Object.create(Object.getPrototypeOf(source) as object) as Record<string, unknown>;
	for (const key of Reflect.ownKeys(source)) {
		if (key === VISIBLE_VALUES) {
			continue;
		}
		const descriptor = Reflect.getOwnPropertyDescriptor(source, key);
		if (descriptor) {
			Object.defineProperty(copy, key, descriptor);
		}
	}
	return copy as S;
}

/**
 * The `toJSON` a builder answers with: `JSON.stringify` calls it, so serialising a builder
 * throws instead of producing the builder's internal fields. Test frameworks (Vitest, Jest,
 * Playwright, Jasmine) do not call `toJSON` when they print a value.
 * @internal
 */
function refuseSerialization(): never {
	throw new CeriosBuilderError(
		"A builder was passed to JSON.stringify, so a .build() is probably missing. " +
			"Serialise the built object (builder.build()) or what has been set so far (builder.buildPartial()).",
		[],
		[],
		{ code: "BUILDER_SERIALIZED" },
	);
}

/**
 * The `asymmetricMatch` a builder answers with: it matches only a builder of the same class
 * with equal values.
 *
 * Test frameworks call `asymmetricMatch` on the expected value. Vitest's `toMatchObject`
 * compares only the string keys of the expected object, and a builder has none, so a builder
 * there (a forgotten `.build()`) matched every object. With this, it matches nothing but an
 * equal builder. When both values are matchers (`expect(builder).toEqual(expect.any(X))`),
 * the frameworks call neither and compare the two structurally, so that comparison fails.
 * @internal
 */
function matchesOnlyAnEqualBuilder(builder: object): (other: unknown) => boolean {
	return (other) => isBuilder(other) && deepEquals(builder, other);
}

/**
 * Proxy handler shared by both auto builders. Real members always win; any other
 * accessed name becomes a bare property setter that delegates to the inherited
 * (hidden) `setProperty`, so copy-on-write re-proxies through `this.constructor`.
 * @internal
 */
export const autoSetterHandler: ProxyHandler<object> = {
	// Vitest recognises a matcher with `"asymmetricMatch" in value`, which a `get` trap alone
	// does not answer. Reporting a property that the target lacks is always allowed.
	has(target, prop) {
		return prop === "asymmetricMatch" || Reflect.has(target, prop);
	},
	get(target, prop, receiver) {
		// Symbols (Symbol.toPrimitive, Symbol.iterator, inspection hooks, ...) forward to the target.
		if (typeof prop === "symbol") {
			return Reflect.get(target, prop, receiver);
		}
		// Reserved names are checked before `prop in target` so this branch stays the single
		// source of truth: a name is reserved because the list says so, not because it happens
		// to resolve on the prototype chain today. `SetterName` is derived from the same list,
		// so the generated types and this runtime can never disagree. `then`, `toJSON` and
		// `asymmetricMatch` are entries with no backing member. `Reflect.get` returns
		// undefined for `then`, which is exactly what makes `await builder` resolve.
		// `auto-builder-core-reserved-names.test.ts` fails if a member escapes the list.
		if (RESERVED_SET.has(prop)) {
			// A builder has no JSON form: JSON.stringify reaching one is a forgotten .build().
			// A toJSON or asymmetricMatch the builder subclass declares itself still wins.
			if (prop === "toJSON" && !("toJSON" in target)) {
				return refuseSerialization;
			}
			if (prop === "asymmetricMatch" && !("asymmetricMatch" in target)) {
				return matchesOnlyAnEqualBuilder(receiver as object);
			}
			return Reflect.get(target, prop, receiver);
		}
		// Subclass custom methods and own fields are not reserved but must still win.
		if (prop in target) {
			return Reflect.get(target, prop, receiver);
		}
		const key = setterNameToKey(prop);
		return (value: unknown) =>
			(receiver as { setProperty(k: PropertyKey, v: unknown): unknown }).setProperty(key, value);
	},
};

/**
 * Options accepted by an auto builder's constructor.
 *
 * The two base builders take `requiredFields` and `validators` in opposite positional
 * order (`CeriosBuilder` is `(data, requiredFields, validators)`, `CeriosClassBuilder` is
 * `(classConstructor, data, validators, requiredFields)`). Naming them removes that trap
 * and lets both auto builders expose one identical constructor shape.
 *
 * Name it as `BuilderInit<User, Path<User>>` for `CeriosAutoBuilder<User>()`, and as
 * `BuilderInit<Person, ClassPath<Person>, DataPropertiesOnly<Person>>` for
 * `CeriosClassAutoBuilder(Person)`.
 *
 * @template T - The type being built
 * @template P - The valid required-field path type for this builder
 * @template Data - The shape the required-fields record is checked against and validators
 * receive: `T` for object builders, `DataPropertiesOnly<T>` for class builders, whose
 * validators run before the class is instantiated and so never see its methods
 */
export type BuilderInit<T extends object, P, Data extends object = T, Settable extends object = Data> = {
	requiredFields?: ReadonlyArray<P> | RequiredFieldsRecord<Data, Settable>;
	validators?: Array<(obj: Partial<Data>) => boolean | string>;
};

/**
 * The return type of a base-builder function: the concrete builder TBuilder extended with
 * the shared-logic class instance TShared.
 *
 * A class declared inside a generic function keeps its base type at the *constraint* of
 * the type parameter - the concrete builder's own setters and statics would vanish from
 * the returned type without this annotation. The instance intersection puts
 * `InstanceType<TBuilder>` first so that where a property setter exists on both sides
 * (base view and derived builder), calls resolve to the derived flavor and brand the
 * derived type's build gate.
 *
 * @example
 * ```typescript
 * function BasePostRequestBuilder<TBuilder extends AutoBuilderBase<BasePostRequest>>(Builder: TBuilder) {
 *   abstract class PostRequestBuilder extends Builder {
 *     addTag(tag: string) {
 *       return this.tags([...(this.buildPartial().tags ?? []), tag]);
 *     }
 *   }
 *   return PostRequestBuilder as BuilderExtension<TBuilder, PostRequestBuilder>;
 * }
 * ```
 *
 * @template TBuilder - The concrete auto-builder constructor being extended
 * @template TShared - The instance type of the shared-logic class
 */
export type BuilderExtension<
	// oxlint-disable-next-line typescript/no-explicit-any -- the canonical mixin constraint; `any[]` keeps every builder constructor assignable
	TBuilder extends abstract new (...args: any[]) => object,
	TShared extends object,
> = (abstract new (...args: ConstructorParameters<TBuilder>) => InstanceType<TBuilder> & TShared) & {
	[K in keyof TBuilder]: TBuilder[K];
};

/**
 * Rejects a single property key that would write through a prototype.
 *
 * `__proto__` used to be reserved, so `SetterName` generated a `__proto__Prop` setter, and `setterNameToKey` mapped it straight
 * back to `__proto__`. On the class builder the resulting `Object.assign` then re-parented
 * the built instance, so it silently stopped being an instance of its own class and lost
 * every method.
 *
 * @throws {CeriosBuilderError} If the key is `__proto__`
 * @internal
 */
export function assertSafeKey(key: PropertyKey): void {
	// Only `__proto__` is rejected. `constructor` and `prototype` are ordinary writable data
	// properties when used as a single key. `__proto__` is different: it has an inherited
	// setter, so assigning it re-parents the object.
	if (key === "__proto__") {
		throw new CeriosBuilderError(`Unsafe property key "__proto__": writing it would re-parent the object.`, [], [], {
			code: "UNSAFE_PROPERTY_KEY",
		});
	}
}

/**
 * Guards the auto-builder constructors' `init` argument.
 *
 * `setRequiredFields` accepts a bare {@link RequiredFieldsRecord}, so passing that same
 * record straight to the constructor - `new B({}, { name: true })` - is an easy mistake.
 * It structurally matches `BuilderInit`, so it used to be accepted silently and produce a
 * builder with *zero* required fields: validation then passed for every incomplete object.
 * Failing loudly is the only safe response.
 *
 * The validators are checked too: one that is not a function failed only at the first build,
 * with a bare `TypeError` reading its `name`.
 *
 * @throws {CeriosBuilderError} If the object has keys but none of them are `BuilderInit` keys,
 * or `validators` is not an array of functions
 * @internal
 */
export function assertBuilderInit(init: object): void {
	const keys = Object.keys(init);
	if (keys.length > 0 && !keys.some((key) => key === "requiredFields" || key === "validators")) {
		throw invalidBuilderOptions(
			`expected { requiredFields?, validators? } but received keys ${keys.map((key) => `"${key}"`).join(", ")}. ` +
				"If you meant to declare required fields, wrap them: { requiredFields: { ... } }",
		);
	}
	const { validators } = init as { validators?: unknown };
	if (validators === undefined) {
		return;
	}
	if (!Array.isArray(validators)) {
		throw invalidBuilderOptions(`validators must be an array of functions, but received ${typeOfValue(validators)}`);
	}
	validators.forEach((validator: unknown, index) => {
		if (typeof validator !== "function") {
			throw invalidBuilderOptions(
				`validators[${index}] must be a function that returns true, false or an error message, but received ${typeOfValue(validator)}`,
			);
		}
	});
}

/** The error for an invalid constructor options object; `problem` ends without a full stop. */
function invalidBuilderOptions(problem: string): CeriosBuilderError {
	return new CeriosBuilderError(`Invalid builder options: ${problem}.`, [], [], { code: "INVALID_OPTIONS" });
}

/**
 * Rejects a validator that is not a function where it is added, instead of at the first build.
 *
 * @param validator - What was passed
 * @param method - The method it was passed to, for the message
 * @throws {CeriosBuilderError} with code `INVALID_OPTIONS`
 * @internal
 */
export function assertValidator(validator: unknown, method: "addValidator" | "addInstanceValidator"): void {
	if (typeof validator !== "function") {
		throw new CeriosBuilderError(
			`${method}() expects a function that returns true, false or an error message, but received ${typeOfValue(validator)}.`,
			[],
			[],
			{ code: "INVALID_OPTIONS" },
		);
	}
}

/**
 * Names the kind of value for an error message: `typeof`, with `null` told apart from objects.
 * @internal
 */
export function typeOfValue(value: unknown): string {
	return value === null ? "null" : typeof value;
}

/**
 * Rejects a builder class that still declares a static removed in 2.0.
 *
 * `static requiredTemplate` (object builders) and `static requiredDataProperties` (class
 * builders) used to list the runtime-required fields. A subclass declaring one is not a
 * reference to a removed symbol, so neither the compiler nor a lint rule reports it, and
 * ignoring it would silently stop validating those fields. Checked when a builder is
 * constructed, which also covers a static declared further up the builder's own hierarchy.
 *
 * @param builderClass - The class being constructed (`new.target`)
 * @param name - The removed static to look for
 * @throws {CeriosBuilderError} If the class or one of its ancestors declares the static
 * @internal
 */
export function assertNoRemovedStatic(
	builderClass: unknown,
	name: "requiredTemplate" | "requiredDataProperties",
): void {
	if (typeof builderClass === "function" && name in builderClass) {
		throw new CeriosBuilderError(
			`${builderClass.name || "This builder"} declares static ${name}, which was removed in 2.0. ` +
				"Pass the fields to the constructor instead, super(data, { requiredFields: [...] }), or call setRequiredFields().",
			[],
			[],
			{ code: "INVALID_OPTIONS" },
		);
	}
}

/**
 * Rejects a positional constructor argument removed in 2.0.
 *
 * Untyped code could still pass required fields as the second argument
 * (`new Builder(data, ["id"])`), or the target class as the first argument of a class builder.
 * Accepting them without their old meaning would drop the required fields without a word.
 *
 * @param message - What was passed, and what to pass instead
 * @throws {CeriosBuilderError} Always
 * @internal
 */
export function throwRemovedConstructorArguments(message: string): never {
	throw new CeriosBuilderError(`${message} This form was removed in 2.0.`, [], [], { code: "INVALID_OPTIONS" });
}

/**
 * Normalises the two accepted required-field shapes - an array of dot-notation paths, or
 * an exhaustive {@link RequiredFieldsRecord} - to the array of paths used internally.
 *
 * @internal
 */
export function toRequiredPaths(fields: ReadonlyArray<unknown> | object): ReadonlyArray<string> {
	if (Array.isArray(fields)) {
		return fields as ReadonlyArray<string>;
	}
	// A key present with the value `undefined` is a field that is not listed. The record type
	// allows it for a required property that accepts `null`
	// (`{ id: true, middleName: strict ? true : undefined }`).
	const record = fields as Record<string, unknown>;
	return Object.keys(record).filter((key) => record[key] !== undefined);
}

/**
 * The payload of a single-key brand type: `T` for `InternalBuilderBrand<T>`.
 * @internal
 */
type BrandPayload<RequiredBrand> = RequiredBrand[keyof RequiredBrand];

/**
 * The keys of a brand payload that a builder has not branded (correctly) yet.
 *
 * The check is per key and type-aware, not a `keyof` difference: a base type's builder can
 * brand a property as its *optional* flavour, which does not satisfy a derived type that
 * strengthens that property to required, and must still be reported.
 *
 * Produces a mapped type to be indexed by its own keys at the use site, rather than the
 * resulting union: a union built inside a type alias keeps the alias name, so the compile
 * error would show `UnbrandedKeys<...>` instead of `"name" | "role"`.
 *
 * @internal
 */
type UnbrandedKeyMap<Self, RequiredBrand> = {
	[K in DemandedKeys<BrandPayload<RequiredBrand>>]: [Self] extends [
		{ [P in keyof RequiredBrand]: Pick<BrandPayload<RequiredBrand>, K & keyof BrandPayload<RequiredBrand>> },
	]
		? never
		: K;
};

/**
 * Shown when `build()` (or another checked build method) is called on `this` inside one of
 * your builder's own methods, and the properties listed first may not have been set yet.
 *
 * ```text
 * The 'this' context of type 'this' is not assignable to method's 'this' of type
 * 'RequiredPropertiesNotSet<"id" | "name" | "role", this, ...>'.
 * ```
 *
 * Inside a method, TypeScript cannot know which properties the *caller* already set before
 * calling the method, so it only counts the ones the method sets itself. To fix it, do one of:
 * - set every listed property in the method before calling `build()`
 * - return the builder and let the caller call `build()`
 * - give the method a concrete `this` type: `buildDefault(this: UserBuilder) { ... }`
 *
 * At a normal call site (`UserBuilder.create().id("1").build()`) you get
 * {@link MissingRequiredProperties} instead, which lists exactly the properties still missing.
 *
 * @template Keys - The required properties of the type being built
 * @template Self - The builder `build()` was called on
 * @template RequiredBrand - Internal: what a fully set builder looks like
 */
// Implementation note: this is the gate itself, not just a label. Wrapping the check in a named
// alias makes TypeScript print it as `RequiredPropertiesNotSet<"id" | "name", ...>` while it
// stays unresolved for a polymorphic `this`, instead of printing the raw conditional, which the
// editor truncates to `RemovedKeysOf<this> | ... | ...`. `Keys` exists only for that display.
// For a concrete receiver the conditional resolves as before: to `Self` when every required
// property is set, otherwise to `MissingRequiredProperties<...>` naming the missing ones.
export type RequiredPropertiesNotSet<Keys extends PropertyKey, Self, RequiredBrand> = [Self] extends [
	RequiredBrand & NoRemovedRequiredProperties,
]
	? Self
	: MissingRequiredProperties<
			UnbrandedKeyMap<Self, RequiredBrand>[Keys & DemandedKeys<BrandPayload<RequiredBrand>>] | RemovedKeysOf<Self>
		>;

/**
 * The `this` type of the compile-time-validated build variants.
 *
 * `Self` is inferred from the receiver, so it sees every brand accumulated along the chain -
 * including inside a builder's own methods, where the receiver is `this` plus brands.
 * - When the type has no required properties there is nothing to check: `unknown`, so
 *   `build()` is callable on a fresh builder. This branch never mentions `Self`, so it also
 *   resolves on an unresolved polymorphic `this`.
 * - Otherwise {@link RequiredPropertiesNotSet} decides: `Self` once every required property is
 *   set and none was removed, else `MissingRequiredProperties<...>` naming what is missing.
 *
 * The key union is computed inline rather than through `DemandedKeys`: a union produced by a
 * type alias keeps the alias name, so the error would read `DemandedKeys<User>` instead of
 * `"id" | "name" | "role"`.
 *
 * @template Self - The receiver type (inferred)
 * @template RequiredBrand - The brand a fully set builder carries
 * @internal
 */
export type BuildableThis<Self, RequiredBrand> = [RequiredKeys<BrandPayload<RequiredBrand>>] extends [never]
	? unknown
	: RequiredPropertiesNotSet<
			{
				// oxlint-disable-next-line typescript/no-empty-object-type -- `{}` is the probe for an optional key, not a value type
				[K in keyof BrandPayload<RequiredBrand>]-?: {} extends Pick<BrandPayload<RequiredBrand>, K> ? never : K;
			}[keyof BrandPayload<RequiredBrand>],
			Self,
			RequiredBrand
		>;

/**
 * The members both auto builders declare identically once their two axes of variation are
 * named: the data view (`T` itself, or `DataPropertiesOnly<T>` for classes) and the brand a
 * fully set builder carries, which gates the validated build variants.
 *
 * There is no nested-path or array-append setter: an auto builder sets a whole root property
 * through its generated setter, and anything finer-grained belongs in a custom method or in a
 * director composing multiple builders.
 *
 * @template T - The type being built
 * @template Data - The settable view of T (`T`, or `DataPropertiesOnly<T>` for classes)
 * @template RequiredBrand - The brand a builder carries once every required property is set
 * @template PathType - The valid required-field path type for this builder
 */
export interface CommonAutoBuilderApi<T extends object, Data extends object, RequiredBrand, PathType> {
	/**
	 * Builds the object. This is the one to use by default.
	 *
	 * - While writing code: shows an error until every required property is set. The error
	 *   lists what is missing, e.g. `MissingRequiredProperties<"name" | "role">`.
	 * - When it runs: checks the required fields and validators you configured.
	 *
	 * Want an incomplete object on purpose (e.g. a negative test)? Use `buildUnsafe()` or
	 * `buildPartial()`.
	 *
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	build<Self>(this: BuildableThis<Self, RequiredBrand>): T;

	/**
	 * Builds the object with the editor check only: the configured required fields and
	 * validators are not run.
	 */
	buildWithoutRuntimeValidation<Self>(this: BuildableThis<Self, RequiredBrand>): T;

	/**
	 * Builds the object with the run-time checks only: callable even when not every required
	 * property is set, but throws if a configured required field is missing or a validator fails.
	 *
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildWithoutCompileTimeValidation(): T;

	/**
	 * Builds the object without any checks - it may be incomplete.
	 * Typical use: deliberately invalid data for a negative test.
	 */
	buildUnsafe(): T;

	/**
	 * Returns what has been set so far, as a partial object. No checks.
	 */
	buildPartial(): Partial<T>;

	/**
	 * Like `build()`, and the result is frozen: its top-level properties cannot be changed.
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildFrozen<Self>(this: BuildableThis<Self, RequiredBrand>): Readonly<T>;

	/**
	 * Like `build()`, and the result is frozen all the way down, including nested objects and
	 * arrays.
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildDeepFrozen<Self>(this: BuildableThis<Self, RequiredBrand>): DeepReadonly<T>;

	/**
	 * Like `build()`, and the result is sealed: properties can be changed, but not added or
	 * removed.
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildSealed<Self>(this: BuildableThis<Self, RequiredBrand>): T;

	/**
	 * Like `build()`, and the result is sealed all the way down, including nested objects and
	 * arrays.
	 * @throws {CeriosBuilderError} If a required field is missing or a validator fails
	 */
	buildDeepSealed<Self>(this: BuildableThis<Self, RequiredBrand>): T;

	/**
	 * Creates an independent copy of the builder with deep-cloned state.
	 *
	 * Declared in the same generic-`Self` shape as the generated setters (rather than
	 * returning `this`) so the base-builder views can expose it while every derived builder
	 * stays assignable to them. `Self` infers to the receiver, so calls behave exactly as a
	 * `this` return would.
	 */
	clone<Self>(this: Self): Self;

	/**
	 * Adds a custom validator that runs during build.
	 *
	 * Generic-`Self` shaped for the same reason as {@link clone}.
	 */
	addValidator<Self>(this: Self, validator: (obj: Partial<Data>) => boolean | string): Self;

	/**
	 * Sets the runtime-validated required field paths.
	 *
	 * Accepts either an array of dot-notation paths, or an exhaustive
	 * {@link RequiredFieldsRecord} that the compiler forces you to keep complete.
	 */
	setRequiredFields(fields: ReadonlyArray<PathType> | RequiredFieldsRecord<Data, BrandPayload<RequiredBrand>>): this;

	/**
	 * Removes a previously set optional property.
	 * For a required property, use {@link removeRequiredProperty}.
	 */
	removeOptionalProperty<K extends OptionalKeys<BrandPayload<RequiredBrand>>>(key: K): this;

	/**
	 * Removes a required property - typically to produce an invalid object for a negative
	 * test. For an optional property, use {@link removeOptionalProperty}.
	 *
	 * The returned builder can no longer use the compile-time-validated build variants
	 * (`build()`, `buildFrozen()`, ...): their compile error lists the removed property. Use
	 * `buildUnsafe()` or `buildPartial()` to get the incomplete object.
	 *
	 * Setting the property again on the returned builder does not lift that restriction - the
	 * compile-time tracking cannot forget a removal. Builders are immutable, so build from the
	 * builder you had before the removal instead.
	 *
	 * @example
	 * ```typescript
	 * const valid = UserBuilder.create().id("1").name("Alice").role("admin");
	 * const withoutName = valid.removeRequiredProperty("name").buildUnsafe(); // { id: "1", role: "admin" }
	 * valid.build(); // still fine - `valid` is unaffected
	 * ```
	 */
	removeRequiredProperty<K extends RequiredKeys<BrandPayload<RequiredBrand>>>(
		key: K,
	): this & RemovedRequiredProperties<K>;

	/**
	 * Removes every property that is not one of the builder's runtime required fields - the
	 * ones passed as `requiredFields` to the constructor or to `setRequiredFields()`. A nested
	 * required path (`"address.city"`) keeps its whole root property.
	 *
	 * "Required" here means that list, not the type: types do not exist at runtime. Without
	 * configured required fields the call **throws**, because it cannot tell which properties to
	 * keep. Configure an empty list (`requiredFields: []`) to clear every property.
	 *
	 * @throws {CeriosBuilderError} with code `REQUIRED_FIELDS_NOT_CONFIGURED` when the builder has
	 * no configured required fields
	 *
	 * @example
	 * ```typescript
	 * // requiredFields: { id: true, name: true }
	 * UserBuilder.create().id("1").name("Alice").email("a@x.io").clearOptionalProperties().build();
	 * // { id: "1", name: "Alice" }
	 * ```
	 */
	clearOptionalProperties(): this;
}

/**
 * The removal members of the base-builder views (`AutoBuilderBase` / `ClassAutoBuilderBase`).
 *
 * Declared in an interface, with the same `this`-returning signatures as the concrete builders,
 * rather than picked from them: `this` stays polymorphic here, so a shared method calling
 * `this.clearOptionalProperties()` gets its own builder type back, and every derived builder
 * satisfies these members with its unchanged signatures. `removeRequiredProperty` only accepts
 * keys required in the base type, which every derived type keeps required.
 * `removeOptionalProperty` is deliberately absent: a derived type may make an optional base
 * property required, and its builder then no longer accepts that key.
 *
 * @template Data - The settable view of the base type
 * @internal
 */
export interface BaseViewRemovalApi<Data> {
	/** Removes a required property; see `removeRequiredProperty` on the builder. */
	removeRequiredProperty<K extends RequiredKeys<Data>>(key: K): this & RemovedRequiredProperties<K>;

	/**
	 * Removes every property that is not one of the builder's runtime required fields; see
	 * `clearOptionalProperties` on the builder. Throws when no required fields are configured.
	 */
	clearOptionalProperties(): this;
}

/**
 * The `setProperty` member of the base-builder views (`AutoBuilderBase` / `ClassAutoBuilderBase`):
 * one overload per settable base key, each typed like the generated setter for that key.
 *
 * A single generic signature (`<K extends keyof TBase>`) cannot be related: comparing a derived
 * builder's `setProperty` to it means relating `Pick<Derived, K>` to `Pick<TBase, K>` for an
 * unknown K, which fails, so every derived builder would be rejected. With one signature per
 * concrete key, each overload relates the way the setter for that key does.
 *
 * Values are `NonNullable`, for the same reason as the base view's setters: a derived type may
 * strengthen an optional base property to required.
 *
 * @template TBase - The base type the shared logic is written against
 * @template Keys - The base keys `setProperty` accepts
 * @internal
 */
export type BaseViewSetProperty<TBase extends object, Keys extends keyof TBase> = UnionToIntersection<
	{
		[K in Keys]-?: <Self>(this: Self, key: K, value: NonNullable<TBase[K]>) => BuilderWithProperty<Self, TBase, K>;
	}[Keys]
>;

/**
 * Whether the object has an own property with exactly this name.
 *
 * A required field is normally a dot-notation path (`"address.city"`), but a property's own
 * name may contain a dot too (`"odata.type"`). When the state holds a property under the full
 * name, that property is what the required field refers to.
 *
 * @internal
 */
function hasOwnKey(obj: object, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Reads the value a required-field path points at, or `undefined` when any step is absent.
 * @internal
 */
function readRequiredPath(actual: object, path: string): unknown {
	if (hasOwnKey(actual, path)) {
		return (actual as Record<string, unknown>)[path];
	}
	let current: unknown = actual;
	for (const key of path.split(".")) {
		if (current === null || current === undefined || typeof current !== "object" || !(key in current)) {
			return undefined;
		}
		current = (current as Record<string, unknown>)[key];
	}
	return current;
}

/**
 * Returns the required-field paths that are not set in the builder state, in the order given.
 * A field holding `null` or `undefined` counts as not set.
 *
 * Shared by both base builders, which previously held identical private copies. Those copies
 * split every path on `.` unconditionally, so a property whose own name contains a dot
 * (`"odata.type"`) was always reported missing.
 *
 * @param actual - The current builder state
 * @param requiredPaths - The required field paths to check
 * @internal
 */
export function findMissingRequiredFields(actual: object, requiredPaths: ReadonlyArray<string>): string[] {
	const missing = new Set<string>();
	for (const path of requiredPaths) {
		const value = readRequiredPath(actual, path);
		if (value === null || value === undefined) {
			missing.add(path);
		}
	}
	return [...missing];
}

/**
 * Picks the properties to keep when clearing optional properties.
 *
 * A required path may be nested (`"address.city"`), in which case the whole root property
 * (`address`) is preserved - the required leaf cannot survive without it. Shared by both
 * base builders so the two cannot drift; `CeriosClassBuilder` previously treated
 * `"address.city"` as a single literal key, found no match, and dropped `address` entirely.
 *
 * A property whose own name contains a dot (`"odata.type"`) is kept under that full name.
 *
 * @throws {CeriosBuilderError} with code `REQUIRED_FIELDS_NOT_CONFIGURED` when `requiredPaths` is
 * `undefined`: no required fields were configured.
 * @internal
 */
export function pickRequiredRoots<T extends object>(
	actual: Partial<T>,
	requiredPaths: ReadonlySet<string> | undefined,
): Partial<T> {
	if (requiredPaths === undefined) {
		// Types do not exist at runtime, so without the list there is nothing to tell a required
		// property from an optional one. Clearing everything would leave build() compiling on an
		// empty object.
		throw new CeriosBuilderError(
			"clearOptionalProperties() keeps the builder's required fields, and none are configured. " +
				"Pass them to the constructor, super(data, { requiredFields: { id: true, name: true } }), or call " +
				"setRequiredFields() first. Pass requiredFields: [] to clear every property.",
			[],
			[],
			{ code: "REQUIRED_FIELDS_NOT_CONFIGURED" },
		);
	}
	const kept: Partial<T> = {};
	for (const path of requiredPaths) {
		const rootKey = (hasOwnKey(actual, path) ? path : path.split(".")[0]) as keyof T;
		if (rootKey in actual && !(rootKey in kept)) {
			kept[rootKey] = actual[rootKey];
		}
	}
	return kept;
}
