import { autoSetterHandler, createBuilderCopy } from "./auto-builder-core";

/**
 * A validator as the builders store it: receives the collected values, returns `true` when
 * valid and `false` or an error message when not.
 * @internal
 */
export type StoredValidator<T> = (obj: Partial<T>) => boolean | string;

/**
 * What an object builder holds. Kept outside the builder, in {@link BUILDER_STATES}, so that no
 * internal name exists on a builder at runtime and every name stays free for a setter.
 * @internal
 */
export interface BuilderState<T extends object> {
	/** The values set so far. Never handed out: every read copies it. */
	readonly data: Partial<T>;
	/** The runtime required fields; `undefined` until configured, which differs from an empty list. */
	readonly requiredFields: ReadonlySet<string> | undefined;
	/** The validators, in the order they were added. */
	readonly validators: ReadonlyArray<StoredValidator<T>>;
}

/**
 * Each builder's state, keyed by the builder.
 *
 * The state cannot live on the builder itself. Ordinary fields and methods are found by the
 * setter proxy's `prop in target` check, so their names had to be reserved, and a property of
 * the user's type with such a name got a `Prop`-suffixed setter. JavaScript `#private` fields
 * are not an option either: they cannot be read through a `Proxy`, and every builder method
 * runs with the proxy as `this`.
 *
 * Only the proxy is registered: it is the builder callers hold, and every method, getter and
 * subclass field initializer runs with it as `this` (the runtime constructors return it).
 * @internal
 */
const BUILDER_STATES = new WeakMap<object, object>();

/**
 * Wraps a freshly made builder object in the setter proxy and records its state.
 *
 * @param target - The builder object: a newly constructed one, or a copy for copy-on-write
 * @param state - Its state
 * @returns The proxy, which is the builder callers see
 * @internal
 */
export function registerBuilder<B extends object, S extends object>(target: B, state: S): B {
	const proxy = new Proxy(target, autoSetterHandler) as B;
	BUILDER_STATES.set(proxy, state);
	return proxy;
}

/**
 * The state of a builder.
 *
 * @throws {TypeError} When `builder` is not a builder: a builder method was detached from its
 * builder (`const { build } = builder; build()`) or called on another object.
 * @internal
 */
export function stateOf<S extends object>(builder: unknown): S {
	const state = typeof builder === "object" && builder !== null ? BUILDER_STATES.get(builder) : undefined;
	if (state === undefined) {
		throw new TypeError(
			"A builder method was called on something that is not a builder. Call it on the builder: builder.build(), not a detached build().",
		);
	}
	return state as S;
}

/**
 * Copy-on-write: a new builder of the same class with the same subclass fields and the given
 * state changes. No constructor runs, because users write `constructor(data?)`, which would
 * drop the required fields and validators; see {@link createBuilderCopy}.
 *
 * @param builder - The builder being forked
 * @param changes - The parts of the state that differ in the new builder
 * @returns The new builder
 * @internal
 */
export function forkBuilder<B extends object, S extends object>(builder: B, changes: Partial<S>): B {
	return registerBuilder(createBuilderCopy(builder), { ...stateOf<S>(builder), ...changes });
}
